'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// A real WebSocket round trip for the sync-confirmation exchange.
//
// Everything else about this feature is unit-testable, but the linchpin is not:
// the whole design rests on registering a NEW message type on a provider's own
// handler table —
//
//     wsProvider.messageHandlers[121] = handler
//
// — and trusting that y-websocket dispatches to it. That claim came from reading
// the library (`this.messageHandlers = messageHandlers.slice()` per instance,
// and `readMessage` indexing it by the decoded type). Reading source has a bad
// record in this codebase: five confident source-reading diagnoses were wrong
// before one measurement solved the media-sheet bug. So this measures it.
//
// Three things it proves that nothing else can:
//
//   1. a handler at a sparse high index is actually invoked;
//   2. registering it does not disturb sync or awareness — the doc still
//      syncs normally over the same socket;
//   3. an UNKNOWN type does not throw on the client, which is what makes a
//      stale service-worker-cached client safe across a deploy.
//
// The server here is a bare `ws` server speaking the same bytes as server.js,
// not server.js itself — that needs a database, a session cookie and a port.
// The byte-level agreement with the real server is covered by
// sync-confirm-protocol-parity.test.js.
//
// Run individually:  node --test tests/sync-confirm-roundtrip.test.js
// Run with suite:    npm test
// ─────────────────────────────────────────────────────────────────────────────

require('ts-node/register/transpile-only');

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const Y = require('yjs');
const WS = require('ws');
const encoding = require('lib0/encoding');
const decoding = require('lib0/decoding');
const syncProtocol = require('y-protocols/sync');
const { WebsocketProvider } = require('y-websocket');

const {
	SYNC_CONFIRM_FLAG_READ_ONLY,
	SYNC_CONFIRM_REQUEST_MESSAGE_TYPE,
	SYNC_CONFIRM_STATE_MESSAGE_TYPE,
	encodeSyncConfirmRequest,
	encodeSyncRepairUpdate,
	readSyncConfirmState,
	stateVectorCovers,
} = require('../src/core/syncConfirm.ts');

const MESSAGE_SYNC = 0;

/** A minimal stand-in for server.js's Yjs room: one doc, the handshake, and our new case. */
function startServer() {
	const serverDoc = new Y.Doc();
	const httpServer = http.createServer();
	const wss = new WS.Server({ server: httpServer });
	const seen = { confirmRequests: 0, updates: 0 };
	let readOnly = false;

	wss.on('connection', (conn) => {
		conn.binaryType = 'arraybuffer';

		conn.on('message', (raw) => {
			const decoder = decoding.createDecoder(new Uint8Array(raw));
			const encoder = encoding.createEncoder();
			switch (decoding.readVarUint(decoder)) {
				case MESSAGE_SYNC: {
					encoding.writeVarUint(encoder, MESSAGE_SYNC);
					const type = syncProtocol.readSyncMessage(decoder, encoder, serverDoc, conn);
					if (type === syncProtocol.messageYjsUpdate) seen.updates += 1;
					if (encoding.length(encoder) > 1) conn.send(encoding.toUint8Array(encoder));
					break;
				}
				case SYNC_CONFIRM_REQUEST_MESSAGE_TYPE: {
					seen.confirmRequests += 1;
					const reply = encoding.createEncoder();
					encoding.writeVarUint(reply, SYNC_CONFIRM_STATE_MESSAGE_TYPE);
					encoding.writeVarUint(reply, readOnly ? SYNC_CONFIRM_FLAG_READ_ONLY : 0);
					encoding.writeVarUint8Array(reply, Y.encodeStateVector(serverDoc));
					conn.send(encoding.toUint8Array(reply));
					break;
				}
				default:
					break;
			}
		});

		// The server's own sync step 1, exactly as server.js sends on attach. This is what draws
		// the client's state out of it — and the message whose reply can be lost, which is the
		// entire reason this feature exists.
		const hello = encoding.createEncoder();
		encoding.writeVarUint(hello, MESSAGE_SYNC);
		syncProtocol.writeSyncStep1(hello, serverDoc);
		conn.send(encoding.toUint8Array(hello));
	});

	return new Promise((resolve) => {
		httpServer.listen(0, '127.0.0.1', () => {
			resolve({
				url: `ws://127.0.0.1:${httpServer.address().port}`,
				doc: serverDoc,
				seen,
				setReadOnly: (value) => { readOnly = value; },
				sendRaw: (frame) => { for (const c of wss.clients) c.send(frame); },
				// `wss.close()` only stops accepting NEW connections; an established upgrade
				// socket keeps the event loop (and `httpServer.close`) alive indefinitely, which
				// makes the whole test file pass and then hang. Terminate the sockets first.
				close: () => new Promise((done) => {
					for (const client of wss.clients) client.terminate();
					wss.close(() => {
						httpServer.closeAllConnections();
						httpServer.close(() => done());
					});
				}),
			});
		});
	});
}

/** Resolves once `check()` is true, so no test depends on a fixed delay. */
async function until(check, what, timeoutMs = 5000) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (check()) return;
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
	throw new Error(`timed out waiting for: ${what}`);
}

// Every test tears down with `provider.destroy()` AND `doc.destroy()`, and both are required.
// `provider.destroy()` clears its own two intervals but not the Awareness instance it created,
// and Awareness holds a 3s interval that only `awareness.destroy()` clears — reachable here
// only by destroying the doc, which Awareness listens to. Drop the `doc.destroy()` and every
// assertion still passes, then the file hangs until the runner kills it.
describe('sync confirmation over a real socket', () => {
	let server;
	before(async () => { server = await startServer(); });
	after(async () => { if (server) await server.close(); });

	it('dispatches to a handler registered at our own message type', async () => {
		// THE claim the whole design rests on. If y-websocket ever stops copying its handler
		// table per instance, or stops indexing it by the decoded type, this is where we find out.
		const doc = new Y.Doc();
		const provider = new WebsocketProvider(server.url, 'confirm-dispatch', doc, {
			WebSocketPolyfill: WS,
			disableBc: true,
		});
		const replies = [];
		provider.messageHandlers[SYNC_CONFIRM_STATE_MESSAGE_TYPE] = (_encoder, decoder) => {
			replies.push(readSyncConfirmState(decoder));
		};

		try {
			await until(() => provider.synced, 'the provider to sync');
			provider.ws.send(encodeSyncConfirmRequest());
			await until(() => replies.length > 0, 'our confirmation reply to be dispatched');

			assert.equal(replies.length, 1);
			assert.equal(replies[0].readOnly, false);
			assert.ok(replies[0].stateVector instanceof Uint8Array);
		} finally {
			provider.destroy();
			doc.destroy();
		}
	});

	it('confirms a healthy sync, and the vector really covers the local edit', async () => {
		const doc = new Y.Doc();
		// Edited BEFORE connecting — the offline-edit case the marker exists for.
		doc.getMap('items').set('ticked offline', true);

		const provider = new WebsocketProvider(server.url, 'confirm-healthy', doc, {
			WebSocketPolyfill: WS,
			disableBc: true,
		});
		const replies = [];
		provider.messageHandlers[SYNC_CONFIRM_STATE_MESSAGE_TYPE] = (_encoder, decoder) => {
			replies.push(readSyncConfirmState(decoder));
		};

		try {
			await until(() => provider.synced, 'the provider to sync');
			// The edit went out as the client's reply to the server's sync step 1.
			await until(() => server.doc.getMap('items').get('ticked offline') === true, 'the edit to land');

			provider.ws.send(encodeSyncConfirmRequest());
			await until(() => replies.length > 0, 'a confirmation reply');

			const serverVector = Y.decodeStateVector(replies[0].stateVector);
			const localVector = Y.decodeStateVector(Y.encodeStateVector(doc));
			assert.equal(stateVectorCovers(serverVector, localVector), true, 'this is what clears the marker');
		} finally {
			provider.destroy();
			doc.destroy();
		}
	});

	it('repairs a gap: an uncovered reply, a diff, then a covered reply', async () => {
		// The actual wedge, reproduced: the client holds an edit the server never received.
		// Simulated by applying the edit to the local doc with the broadcast suppressed, which
		// is indistinguishable from a frame lost on a dying socket.
		const doc = new Y.Doc();
		const provider = new WebsocketProvider(server.url, 'confirm-repair', doc, {
			WebSocketPolyfill: WS,
			disableBc: true,
		});
		const replies = [];
		provider.messageHandlers[SYNC_CONFIRM_STATE_MESSAGE_TYPE] = (_encoder, decoder) => {
			replies.push(readSyncConfirmState(decoder));
		};

		try {
			await until(() => provider.synced, 'the provider to sync');

			// `transact` with the provider as origin: y-websocket skips broadcasting its own
			// origin, so the update stays local exactly as a lost frame would.
			doc.transact(() => { doc.getMap('items').set('never arrived', true); }, provider);
			assert.equal(server.doc.getMap('items').get('never arrived'), undefined, 'the gap exists');

			provider.ws.send(encodeSyncConfirmRequest());
			await until(() => replies.length === 1, 'the first reply');

			const localVector = Y.decodeStateVector(Y.encodeStateVector(doc));
			const firstServerVector = Y.decodeStateVector(replies[0].stateVector);
			assert.equal(stateVectorCovers(firstServerVector, localVector), false, 'server admits it is behind');

			// What DocumentManager does next: diff against the bytes it was handed, send, re-ask.
			const updatesBefore = server.seen.updates;
			provider.ws.send(encodeSyncRepairUpdate(Y.encodeStateAsUpdate(doc, replies[0].stateVector)));
			provider.ws.send(encodeSyncConfirmRequest());

			await until(() => replies.length === 2, 'the reply to the second question');
			assert.equal(server.seen.updates, updatesBefore + 1, 'the repair was read as an ordinary update');
			assert.equal(server.doc.getMap('items').get('never arrived'), true, 'the edit finally landed');
			assert.equal(
				stateVectorCovers(Y.decodeStateVector(replies[1].stateVector), localVector),
				true,
				'one round trip both repaired and confirmed'
			);
		} finally {
			provider.destroy();
			doc.destroy();
		}
	});

	it('reports a read-only connection instead of inviting a 1008', async () => {
		server.setReadOnly(true);
		const doc = new Y.Doc();
		const provider = new WebsocketProvider(server.url, 'confirm-readonly', doc, {
			WebSocketPolyfill: WS,
			disableBc: true,
		});
		const replies = [];
		provider.messageHandlers[SYNC_CONFIRM_STATE_MESSAGE_TYPE] = (_encoder, decoder) => {
			replies.push(readSyncConfirmState(decoder));
		};

		try {
			await until(() => provider.synced, 'the provider to sync');
			provider.ws.send(encodeSyncConfirmRequest());
			await until(() => replies.length > 0, 'a confirmation reply');
			assert.equal(replies[0].readOnly, true);
		} finally {
			provider.destroy();
			doc.destroy();
			server.setReadOnly(false);
		}
	});

	it('registering our type leaves sync and awareness alone', async () => {
		// The reason a per-instance handler table was chosen over patching the library. If this
		// broke, it would break everything, so it is worth one explicit assertion.
		server.doc.getMap('items').set('from the server', true);

		const doc = new Y.Doc();
		const provider = new WebsocketProvider(server.url, 'confirm-no-interference', doc, {
			WebSocketPolyfill: WS,
			disableBc: true,
		});
		provider.messageHandlers[SYNC_CONFIRM_STATE_MESSAGE_TYPE] = () => {};

		try {
			await until(() => doc.getMap('items').get('from the server') === true, 'normal sync to still work');
			doc.getMap('items').set('from the client', true);
			await until(() => server.doc.getMap('items').get('from the client') === true, 'outbound sync to still work');
		} finally {
			provider.destroy();
			doc.destroy();
		}
	});

	it('survives an unknown message type without throwing — the stale-client case', async () => {
		// A service-worker-cached client can outlive a deploy, so the server may speak a type it
		// has never heard of. y-websocket logs "Unable to compute message" and carries on; this
		// pins that it does not throw and does not take the connection down with it.
		const doc = new Y.Doc();
		const provider = new WebsocketProvider(server.url, 'confirm-unknown-type', doc, {
			WebSocketPolyfill: WS,
			disableBc: true,
		});

		const originalError = console.error;
		const swallowed = [];
		console.error = (...args) => { swallowed.push(args.join(' ')); };
		try {
			await until(() => provider.synced, 'the provider to sync');

			// Type 99: registered by nobody on either side.
			const mystery = encoding.createEncoder();
			encoding.writeVarUint(mystery, 99);
			encoding.writeVarUint8Array(mystery, new Uint8Array([1, 2, 3]));
			server.sendRaw(encoding.toUint8Array(mystery));

			await until(() => swallowed.length > 0, 'the library to complain about it');
			assert.match(swallowed.join('\n'), /Unable to compute message/);

			// Still alive and still syncing afterwards, which is the part that matters.
			assert.equal(provider.wsconnected, true);
			doc.getMap('items').set('after the mystery frame', true);
			await until(
				() => server.doc.getMap('items').get('after the mystery frame') === true,
				'sync to carry on regardless'
			);
		} finally {
			console.error = originalError;
			provider.destroy();
			doc.destroy();
		}
	});
});
