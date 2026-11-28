'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Tests for src/core/syncConfirm.ts — the "did you actually receive my edits?"
// exchange that replaced clearing a room's unsent-edit marker on `synced`.
//
// Why this is tested rather than trusted: the thing it replaced was a one-line
// clear under a comment that confidently said the wrong thing, and the cost of
// being wrong is silent data loss. A phone kept every checklist tick, the
// marker said nothing was owed, and a collaborator saw a stale list for hours.
//
// Two properties carry the whole fix and neither is obvious from reading:
//
//   1. coverage must check EVERY clientID, not ours. A Y.Doc gets a fresh
//      clientID per session, so yesterday's offline edits are attributed to an
//      id this session has never used. Checking only `doc.clientID` would miss
//      exactly the edits this exists for.
//   2. being wrong must fail CONSERVATIVELY — unreadable, truncated or absent
//      evidence has to leave the marker set. "Clear unless proven" is the bug
//      we are removing.
//
// The round trip through real yjs state vectors is deliberate: a hand-built Map
// would not catch a framing mistake, and framing is where two hand-written
// halves of a protocol drift.
//
// Run individually:  node --test tests/sync-confirm.test.js
// Run with suite:    npm test
// ─────────────────────────────────────────────────────────────────────────────

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const Y = require('yjs');

const {
	SYNC_CONFIRM_FLAG_READ_ONLY,
	SYNC_CONFIRM_REQUEST_MESSAGE_TYPE,
	SYNC_CONFIRM_STATE_MESSAGE_TYPE,
	decodeSyncConfirmState,
	describeUncoveredClients,
	encodeSyncConfirmRequest,
	encodeSyncConfirmState,
	encodeSyncRepairUpdate,
	stateVectorCovers,
} = require('../src/core/syncConfirm.ts');

/** The state vector of a doc, as the Map both sides compare. */
function vectorOf(doc) {
	return Y.decodeStateVector(Y.encodeStateVector(doc));
}

describe('wire format', () => {
	it('encodes a request as a single byte carrying the message type', () => {
		const frame = encodeSyncConfirmRequest();
		assert.equal(frame.length, 1, 'a request has no payload, so it should be one varint byte');
		assert.equal(frame[0], SYNC_CONFIRM_REQUEST_MESSAGE_TYPE);
	});

	it('round-trips a reply, flags and state vector intact', () => {
		const doc = new Y.Doc();
		doc.getText('t').insert(0, 'hello');
		const vector = Y.encodeStateVector(doc);

		const parsed = decodeSyncConfirmState(encodeSyncConfirmState(0, vector));
		assert.equal(parsed.readOnly, false);
		assert.deepEqual(Array.from(parsed.stateVector), Array.from(vector));
		assert.deepEqual(Y.decodeStateVector(parsed.stateVector), vectorOf(doc));
	});

	it('round-trips the read-only flag', () => {
		const doc = new Y.Doc();
		doc.getText('t').insert(0, 'x');
		const parsed = decodeSyncConfirmState(
			encodeSyncConfirmState(SYNC_CONFIRM_FLAG_READ_ONLY, Y.encodeStateVector(doc))
		);
		assert.equal(parsed.readOnly, true);
	});

	it('carries an empty state vector for a server that holds nothing', () => {
		const parsed = decodeSyncConfirmState(encodeSyncConfirmState(0, Y.encodeStateVector(new Y.Doc())));
		assert.equal(parsed.readOnly, false);
		assert.equal(Y.decodeStateVector(parsed.stateVector).size, 0);
	});

	it('refuses to read a frame of the wrong message type', () => {
		// The handler is registered per message type so this should be unreachable in practice.
		// It matters anyway: a throw here is caught by the caller and leaves the marker SET,
		// whereas returning a plausible empty vector would read as "server has nothing" and
		// could not be told apart from a real answer.
		assert.throws(() => decodeSyncConfirmState(encodeSyncConfirmRequest()), /message type/);
	});

	it('keeps the two message types distinct and single-byte', () => {
		assert.notEqual(SYNC_CONFIRM_REQUEST_MESSAGE_TYPE, SYNC_CONFIRM_STATE_MESSAGE_TYPE);
		for (const type of [SYNC_CONFIRM_REQUEST_MESSAGE_TYPE, SYNC_CONFIRM_STATE_MESSAGE_TYPE]) {
			assert.ok(type > 3, 'must sit clear of y-websocket/y-protocols types 0-3');
			assert.ok(type < 128, 'must stay inside one varint byte');
		}
	});
});

describe('the two hand-written halves of the protocol agree on the bytes', () => {
	// The parity test next door checks that server.js uses the right CONSTANTS and the right
	// CALLS. This checks the actual bytes: build a reply with raw lib0 exactly the way
	// server.js does, hand it to the client's reader, and run the real decision on the result.
	// If the framing ever drifts, this fails here rather than as "sync quietly stopped working".
	const encoding = require('lib0/encoding');
	const decoding = require('lib0/decoding');

	/** Line-for-line what server.js writes in the MESSAGE_SYNC_CONFIRM_REQUEST case. */
	function serverReply(doc, readOnly) {
		const confirmEncoder = encoding.createEncoder();
		encoding.writeVarUint(confirmEncoder, SYNC_CONFIRM_STATE_MESSAGE_TYPE);
		encoding.writeVarUint(confirmEncoder, readOnly ? SYNC_CONFIRM_FLAG_READ_ONLY : 0);
		encoding.writeVarUint8Array(confirmEncoder, Y.encodeStateVector(doc));
		return encoding.toUint8Array(confirmEncoder);
	}

	/** What y-websocket's readMessage hands a registered handler: type already consumed. */
	function clientRead(frame) {
		const decoder = decoding.createDecoder(frame);
		assert.equal(decoding.readVarUint(decoder), SYNC_CONFIRM_STATE_MESSAGE_TYPE);
		return require('../src/core/syncConfirm.ts').readSyncConfirmState(decoder);
	}

	it('produces byte-identical frames from both encoders', () => {
		const doc = new Y.Doc();
		doc.getMap('items').set('item-1', true);
		for (const readOnly of [false, true]) {
			const flags = readOnly ? SYNC_CONFIRM_FLAG_READ_ONLY : 0;
			assert.deepEqual(
				Array.from(serverReply(doc, readOnly)),
				Array.from(encodeSyncConfirmState(flags, Y.encodeStateVector(doc))),
				'server.js and syncConfirm.ts must frame a reply the same way'
			);
		}
	});

	it('the client reads a caught-up server as covered, and clears nothing else', () => {
		const mine = new Y.Doc();
		mine.getMap('items').set('item-1', true);
		const server = new Y.Doc();
		Y.applyUpdate(server, Y.encodeStateAsUpdate(mine));

		const state = clientRead(serverReply(server, false));
		assert.equal(state.readOnly, false);
		assert.equal(stateVectorCovers(Y.decodeStateVector(state.stateVector), vectorOf(mine)), true);
	});

	it('the client reads a behind server as not covered, and the diff it then builds repairs it', () => {
		const mine = new Y.Doc();
		mine.getMap('items').set('ticked at Costco', true);
		const server = new Y.Doc();

		const state = clientRead(serverReply(server, false));
		assert.equal(stateVectorCovers(Y.decodeStateVector(state.stateVector), vectorOf(mine)), false);

		// The client diffs against the bytes it was handed — not a re-encoded Map — so this is
		// the exact value DocumentManager passes to encodeStateAsUpdate.
		Y.applyUpdate(server, Y.encodeStateAsUpdate(mine, state.stateVector));
		assert.equal(server.getMap('items').get('ticked at Costco'), true);

		// And the follow-up question now answers covered, which is what clears the marker.
		const after = clientRead(serverReply(server, false));
		assert.equal(stateVectorCovers(Y.decodeStateVector(after.stateVector), vectorOf(mine)), true);
	});

	it('a read-only server reply is readable and still reports the gap', () => {
		const mine = new Y.Doc();
		mine.getMap('items').set('a viewer edited this', true);
		const state = clientRead(serverReply(new Y.Doc(), true));
		assert.equal(state.readOnly, true, 'a viewer must not be told to push a diff');
		assert.equal(stateVectorCovers(Y.decodeStateVector(state.stateVector), vectorOf(mine)), false);
	});
});

describe('stateVectorCovers', () => {
	it('is satisfied when the server holds exactly what we hold', () => {
		const mine = new Y.Doc();
		mine.getText('t').insert(0, 'synced content');
		const server = new Y.Doc();
		Y.applyUpdate(server, Y.encodeStateAsUpdate(mine));
		assert.equal(stateVectorCovers(vectorOf(server), vectorOf(mine)), true);
	});

	it('is satisfied when the server is AHEAD of us', () => {
		const mine = new Y.Doc();
		mine.getText('t').insert(0, 'mine');
		const server = new Y.Doc();
		Y.applyUpdate(server, Y.encodeStateAsUpdate(mine));
		server.getText('t').insert(0, 'somebody else typed this');
		assert.equal(stateVectorCovers(vectorOf(server), vectorOf(mine)), true);
	});

	it('FAILS when the server never received our edit — the whole point', () => {
		const mine = new Y.Doc();
		mine.getText('t').insert(0, 'the checklist tick that never left the phone');
		assert.equal(stateVectorCovers(vectorOf(new Y.Doc()), vectorOf(mine)), false);
	});

	it('FAILS when the server has only part of our edits', () => {
		const mine = new Y.Doc();
		mine.getText('t').insert(0, 'first');
		const server = new Y.Doc();
		Y.applyUpdate(server, Y.encodeStateAsUpdate(mine));
		mine.getText('t').insert(0, 'second, sent into a dead socket');
		assert.equal(stateVectorCovers(vectorOf(server), vectorOf(mine)), false);
	});

	it('FAILS on edits from a PREVIOUS session, not just the current clientID', () => {
		// The case that makes checking EVERY clientID load-bearing, and the reason a naive
		// `serverSV[doc.clientID] >= localSV[doc.clientID]` would have shipped looking correct.
		//
		// A Y.Doc gets a fresh clientID every session, so a tick made offline yesterday is
		// attributed to an id today's session has never used. Two ticks on different checklist
		// items are independent operations on the same map, so today's can integrate on the
		// server while yesterday's is still missing — the server's vector then covers OUR
		// clientID exactly, and only looking further finds the hole.
		const yesterday = new Y.Doc();
		yesterday.getMap('items').set('item-3', true);

		// Today's session loads yesterday's work out of IndexedDB, then ticks another item.
		const today = new Y.Doc();
		Y.applyUpdate(today, Y.encodeStateAsUpdate(yesterday));
		today.getMap('items').set('item-7', true);

		// The server received only today's tick.
		const server = new Y.Doc();
		Y.applyUpdate(server, Y.encodeStateAsUpdate(today, Y.encodeStateVector(yesterday)));

		const serverVector = vectorOf(server);
		const localVector = vectorOf(today);
		assert.equal(
			serverVector.get(today.clientID),
			localVector.get(today.clientID),
			'the trap: our own clientID is fully covered'
		);
		assert.equal(serverVector.has(yesterday.clientID), false);
		assert.equal(stateVectorCovers(serverVector, localVector), false, 'yesterday is still owed');

		// And the repair closes it, which is what the marker is waiting for.
		Y.applyUpdate(server, Y.encodeStateAsUpdate(today, Y.encodeStateVector(server)));
		assert.equal(stateVectorCovers(vectorOf(server), vectorOf(today)), true);
		assert.equal(server.getMap('items').get('item-3'), true);
	});

	it('treats an empty local vector as covered — we owe nothing', () => {
		const server = new Y.Doc();
		server.getText('t').insert(0, 'server content');
		assert.equal(stateVectorCovers(vectorOf(server), new Map()), true);
		assert.equal(stateVectorCovers(new Map(), new Map()), true);
	});

	it('treats a local clock of 0 as covered even though the server has never heard of us', () => {
		// A clientID at clock 0 has produced nothing, so an absent server entry (read as 0)
		// genuinely covers it. Getting this backwards would mark every fresh doc as owing.
		assert.equal(stateVectorCovers(new Map(), new Map([[42, 0]])), true);
		assert.equal(stateVectorCovers(new Map(), new Map([[42, 1]])), false);
	});
});

describe('the repair diff', () => {
	it('carries only what the server is missing, and applying it makes the server covered', () => {
		const mine = new Y.Doc();
		mine.getText('t').insert(0, 'already synced. ');
		const server = new Y.Doc();
		Y.applyUpdate(server, Y.encodeStateAsUpdate(mine));
		mine.getText('t').insert(0, 'never arrived. ');

		assert.equal(stateVectorCovers(vectorOf(server), vectorOf(mine)), false);

		// What the client sends: diffed against the vector the server just handed it.
		const diff = Y.encodeStateAsUpdate(mine, Y.encodeStateVector(server));
		const whole = Y.encodeStateAsUpdate(mine);
		assert.ok(diff.length < whole.length, 'a diff, not a full document resend');

		Y.applyUpdate(server, diff);
		assert.equal(stateVectorCovers(vectorOf(server), vectorOf(mine)), true);
		assert.equal(server.getText('t').toString(), mine.getText('t').toString());
	});

	it('frames the repair as an ordinary Yjs sync update the server already knows how to read', () => {
		const mine = new Y.Doc();
		mine.getText('t').insert(0, 'repair me');
		const frame = encodeSyncRepairUpdate(Y.encodeStateAsUpdate(mine));

		// messageSync, then y-protocols' messageYjsUpdate. Both single-byte varints, so they can
		// be read straight off the front — if either moved, the server would silently ignore the
		// frame and the edits would stay stranded.
		assert.equal(frame[0], 0, 'y-websocket messageSync');
		assert.equal(frame[1], 2, 'y-protocols messageYjsUpdate');
		assert.notEqual(frame[0], SYNC_CONFIRM_REQUEST_MESSAGE_TYPE);
	});
});

describe('describeUncoveredClients', () => {
	it('names who the server is behind on and by how much', () => {
		const behind = describeUncoveredClients(new Map([[1, 5]]), new Map([[1, 9], [2, 3]]));
		assert.deepEqual(behind, [
			{ client: 1, local: 9, server: 5 },
			{ client: 2, local: 3, server: 0 },
		]);
	});

	it('reports nothing when the server is caught up', () => {
		assert.deepEqual(describeUncoveredClients(new Map([[1, 9]]), new Map([[1, 9]])), []);
	});

	it('puts the worst offender first and caps the list', () => {
		// This ends up in localStorage via the breadcrumbs, and a long-lived doc accumulates a
		// clientID per session, so it has to be bounded — and a truncated list is only useful if
		// the biggest gap survives the truncation.
		const local = new Map([[1, 2], [2, 100], [3, 4], [4, 50], [5, 7], [6, 9]]);
		const behind = describeUncoveredClients(new Map(), local);
		assert.equal(behind.length, 4);
		assert.equal(behind[0].client, 2);
		assert.equal(behind[1].client, 4);
	});

	it('honours an explicit limit, including zero', () => {
		const local = new Map([[1, 1], [2, 2]]);
		assert.equal(describeUncoveredClients(new Map(), local, 1).length, 1);
		assert.equal(describeUncoveredClients(new Map(), local, 0).length, 0);
	});
});
