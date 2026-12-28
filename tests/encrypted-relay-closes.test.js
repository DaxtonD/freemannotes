'use strict';

// What a device does when the relay closes an encrypted note's connection saying "deleted" (attack
// review M7, 2026-12-28).
//
// The server can't edit an encrypted workspace's note list, so a device told a note was deleted takes
// it out of the list itself (plan decision 45d). That close is only the server's word, though, and
// encryption exists because the server isn't trusted: acted on blindly, a hostile or broken server
// could delete any note from every device's list. Both real ways a note gets deleted start in the
// trash, so the device acts only for a note already in the trash here. Anything else stays, with its
// copy open (destroying it would only reopen it and be refused again).
//
// A real DocumentManager with fake connections (tests/helpers/documentManagerHarness.js).
//
// Run individually:  node --test tests/encrypted-relay-closes.test.js

const harness = require('./helpers/documentManagerHarness');
const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const Y = require('yjs');

const markers = require('../src/core/roomOfflineEditMarkers.ts');

const FAMILY = '0b3e6a52-6f0c-4b9f-9a51-2b7b7d0c1a01';
const NOTE = '9d1c2f3e-0000-4000-8000-000000000001';

/** A change that arrives from another device, as the relay applies it: not a local edit. */
function fromAnotherDevice(doc, change) {
	const other = new Y.Doc();
	Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
	change(other.getMap('metadata'));
	Y.applyUpdate(doc, Y.encodeStateAsUpdate(other, Y.encodeStateVector(doc)));
}

async function openNote() {
	const manager = harness.makeManager({ workspaceId: FAMILY, encryptedWorkspaceIds: [FAMILY] });
	const note = await harness.openNote(manager, FAMILY, NOTE);
	note.connection.becomeConnected();
	const deleted = [];
	manager.deleteNote = async (noteId) => {
		deleted.push(noteId);
	};
	return { manager, deleted, ...note };
}

beforeEach(() => {
	harness.reset();
	markers.resetRoomOfflineEditMarkerCacheForTests();
});

describe('the relay says a note was deleted', () => {
	it('a note in the trash here is taken out of the list', async () => {
		const { connection, deleted, doc } = await openNote();
		fromAnotherDevice(doc, (metadata) => {
			metadata.set('trashed', true);
			metadata.set('trashedAt', new Date().toISOString());
		});
		connection.close(1008, 'deleted');
		await harness.tick();
		assert.deepEqual(deleted, [NOTE]);
	});

	it('a note NOT in the trash here stays: the server alone can\'t delete it', async () => {
		const { manager, connection, deleted, roomName } = await openNote();
		connection.close(1008, 'deleted');
		await harness.tick();
		await harness.tick();
		assert.deepEqual(deleted, []);
		assert.ok(manager.docs.has(roomName), 'its copy stays open, not destroyed to be refused again');
		assert.equal(connection.destroyed, undefined);
	});

	it('a note restored since stays too', async () => {
		const { connection, deleted, doc } = await openNote();
		fromAnotherDevice(doc, (metadata) => metadata.set('trashed', true));
		fromAnotherDevice(doc, (metadata) => metadata.set('trashed', false));
		connection.close(1008, 'deleted');
		await harness.tick();
		assert.deepEqual(deleted, []);
	});

	it('a trashed note with edits not sent yet stays as well, so they aren\'t lost with it', async () => {
		const { connection, deleted, doc, roomName } = await openNote();
		fromAnotherDevice(doc, (metadata) => metadata.set('trashed', true));
		doc.transact(() => doc.getMap('metadata').set('title', 'one more thing'));
		assert.ok(markers.hasRoomOfflineEdit(roomName));
		connection.close(1008, 'deleted');
		await harness.tick();
		assert.deepEqual(deleted, []);
	});
});
