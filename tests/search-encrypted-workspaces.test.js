'use strict';

// Server search next to an encrypted workspace (server/noteMediaRouter.js). An encrypted workspace's
// note and registry rows are empty by design (the content lives in the relay), and decoding empty
// bytes throws. Found running the app: the first person with an encrypted workspace lost server
// search across EVERY workspace, because one throw failed the whole request (and the failed-links
// list the same way). Empty or unreadable rows now name nothing and fail nothing.
//
// Run individually:  node --test tests/search-encrypted-workspaces.test.js

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const Y = require('yjs');
const { decodeCollectionRegistryState, decodeLabelRegistryState } = require('../server/noteMediaRouter');

function registryState(arrayName, rows) {
	const doc = new Y.Doc();
	const list = doc.getArray(arrayName);
	for (const row of rows) {
		const entry = new Y.Map();
		for (const [key, value] of Object.entries(row)) entry.set(key, value);
		list.push([entry]);
	}
	return Buffer.from(Y.encodeStateAsUpdate(doc));
}

describe('search reads registries without tripping over encrypted workspaces', () => {
	it('names nothing for an empty or unreadable registry, and throws for neither', () => {
		for (const state of [Buffer.alloc(0), null, undefined, Buffer.from([0xff, 0x01, 0x02])]) {
			assert.deepEqual([...decodeCollectionRegistryState(state)], []);
			assert.deepEqual([...decodeLabelRegistryState(state)], []);
		}
	});

	it('still reads an ordinary registry, collection paths included', () => {
		const collections = decodeCollectionRegistryState(registryState('collections', [
			{ id: 'home', name: 'Home' },
			{ id: 'kitchen', name: 'Kitchen', parentId: 'home' },
			{ id: 'broken', name: '' },
		]));
		assert.equal(collections.get('home'), 'Home');
		assert.equal(collections.get('kitchen'), 'Home / Kitchen');
		assert.equal(collections.has('broken'), false);

		const labels = decodeLabelRegistryState(registryState('labels', [{ id: 'l1', name: 'Urgent' }, { id: '', name: 'Nameless' }]));
		assert.deepEqual([...labels], [['l1', 'Urgent']]);
	});
});
