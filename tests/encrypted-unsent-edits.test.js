'use strict';

// An encrypted room's change counts as unsent until the relay acknowledges it, connected or not
// (attack review M1, 2026-12-28).
//
// Signing out deletes encrypted workspaces from the device, and the server can't rebuild one, so the
// sign-out screen lists what hasn't reached the server from the rooms' unsent-edit marks. Those marks
// used to be written only for edits made with no connection. An edit sent on a socket that looked
// connected but wasn't delivering, or on a page closed before the acknowledgement came back, left no
// mark, and the next sign-out said everything was sent and deleted it. Now every local change in a
// connected encrypted room is marked (quietly: no breadcrumb) and the mark clears on the relay's
// `confirmed`.
//
// A real DocumentManager with fake connections (tests/helpers/documentManagerHarness.js).
//
// Run individually:  node --test tests/encrypted-unsent-edits.test.js

const harness = require('./helpers/documentManagerHarness');
const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const markers = require('../src/core/roomOfflineEditMarkers.ts');
const breadcrumbs = require('../src/core/syncBreadcrumbs.ts');
const { findUnsentEncryptedChanges } = require('../src/core/e2ee/signOutHere.ts');

const FAMILY = '0b3e6a52-6f0c-4b9f-9a51-2b7b7d0c1a01';
const PLAIN = '7f2a9c14-3d55-4e2b-8c6e-5a9d0e7b3c02';
const NOTE = '9d1c2f3e-0000-4000-8000-000000000001';

const markerCrumbs = () => {
	const { counts } = breadcrumbs.readSyncBreadcrumbs();
	return { set: counts['marker-set'] ?? 0, cleared: counts['marker-cleared'] ?? 0 };
};

function edit(doc, origin = null) {
	doc.transact(() => doc.getMap('metadata').set('title', `edited ${Math.random()}`), origin);
}

async function connectedEncryptedNote() {
	const manager = harness.makeManager({ workspaceId: FAMILY, encryptedWorkspaceIds: [FAMILY] });
	const note = await harness.openNote(manager, FAMILY, NOTE);
	assert.ok(note.connection instanceof harness.FakeEncryptedRoomConnection, 'an encrypted room goes through the relay');
	note.connection.becomeConnected();
	return { manager, ...note };
}

beforeEach(() => {
	harness.reset();
	markers.resetRoomOfflineEditMarkerCacheForTests();
});

describe('an encrypted room that looks connected', () => {
	it('marks a change until the relay acknowledges it, then clears', async () => {
		const { doc, connection, roomName } = await connectedEncryptedNote();
		edit(doc);
		assert.equal(markers.hasRoomOfflineEdit(roomName), true, 'sent is not received: the mark is the only record');
		connection.confirm();
		assert.equal(markers.hasRoomOfflineEdit(roomName), false, 'acknowledged: nothing owed');
	});

	it('keeps the mark when the socket dies before the acknowledgement (the half-dead socket)', async () => {
		const { doc, connection, roomName } = await connectedEncryptedNote();
		edit(doc);
		connection.close();
		assert.equal(markers.hasRoomOfflineEdit(roomName), true);
	});

	it('keeps the mark across a page reload, so the sign-out screen lists the note by its title', async () => {
		const { doc, roomName } = await connectedEncryptedNote();
		edit(doc);
		// The page closes before the acknowledgement; the next page starts from storage.
		markers.resetRoomOfflineEditMarkerCacheForTests();
		assert.ok(markers.readRoomsWithOfflineEdits().includes(roomName));
		const unsent = await findUnsentEncryptedChanges({ userId: 'u1', deviceId: 'd1', encryptedWorkspaceIds: [FAMILY] });
		assert.deepEqual(unsent.map((change) => change.kind === 'note' && change.roomName), [roomName]);
	});

	it('counts a change of any origin, since the relay sends them all', async () => {
		const { manager, doc, connection, roomName } = await connectedEncryptedNote();
		edit(doc, manager.internalOrigin);
		assert.equal(markers.hasRoomOfflineEdit(roomName), true);
		connection.confirm();
		edit(doc, manager.accessOrigin);
		assert.equal(markers.hasRoomOfflineEdit(roomName), true);
	});

	it('writes no breadcrumbs for the routine mark and clear: the ring is for the offline trail', async () => {
		const { doc, connection } = await connectedEncryptedNote();
		const before = markerCrumbs();
		for (let index = 0; index < 5; index += 1) {
			edit(doc);
			connection.confirm();
		}
		assert.deepEqual(markerCrumbs(), before);
	});

	it('a read-only connection marks nothing: the server takes nothing from it', async () => {
		const manager = harness.makeManager({ workspaceId: FAMILY, encryptedWorkspaceIds: [FAMILY] });
		const { doc, connection, roomName } = await harness.openNote(manager, FAMILY, NOTE);
		connection.becomeConnected({ readOnly: true });
		edit(doc, manager.internalOrigin);
		assert.equal(markers.hasRoomOfflineEdit(roomName), false);
	});
});

describe('the offline trail is unchanged', () => {
	it('an encrypted edit with no connection is marked the ordinary way, with its breadcrumb', async () => {
		const manager = harness.makeManager({ workspaceId: FAMILY, encryptedWorkspaceIds: [FAMILY] });
		const { doc, roomName } = await harness.openNote(manager, FAMILY, NOTE);
		const before = markerCrumbs();
		edit(doc);
		assert.equal(markers.hasRoomOfflineEdit(roomName), true);
		assert.equal(markerCrumbs().set, before.set + 1);
	});

	it('a quiet mark edited again offline becomes an ordinary one, and its clear is recorded', async () => {
		const { doc, connection, roomName } = await connectedEncryptedNote();
		edit(doc);
		connection.close();
		const before = markerCrumbs();
		edit(doc);
		assert.equal(markerCrumbs().set, before.set + 1, 'the offline edit shows in the trail');
		connection.becomeConnected();
		connection.confirm();
		assert.equal(markers.hasRoomOfflineEdit(roomName), false);
		assert.equal(markerCrumbs().cleared, before.cleared + 1);
	});

	it('an ordinary room that is connected is not marked: y-websocket rooms aren\'t deleted on sign-out', async () => {
		const manager = harness.makeManager({ workspaceId: PLAIN });
		const { doc, connection, roomName } = await harness.openNote(manager, PLAIN, NOTE);
		assert.ok(connection instanceof harness.FakeWebsocketProvider);
		connection.wsconnected = true;
		edit(doc);
		assert.equal(markers.hasRoomOfflineEdit(roomName), false);
	});
});
