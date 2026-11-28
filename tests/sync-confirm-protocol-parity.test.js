'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// The sync-confirmation message types are declared TWICE — in
// src/core/syncConfirm.ts (TS/ESM, bundled by Vite) and in server.js (CJS) —
// because this codebase has no shared-module seam across that boundary and
// inventing one for three integers is not worth it.
//
// The duplication is safe only if something enforces it, because drift is
// SILENT: each side ignores a message type it does not recognise, so a mismatch
// does not throw, does not log, and does not break the build. It just means
// confirmations are never answered, markers are never cleared, and every room
// with an offline edit keeps a socket forever. That is the failure mode this
// test exists to prevent — the same reasoning as locale-parity.test.js.
//
// Read as TEXT, not imported, because server.js cannot be required without
// starting a server and binding a port.
//
// Run individually:  node --test tests/sync-confirm-protocol-parity.test.js
// Run with suite:    npm test
// ─────────────────────────────────────────────────────────────────────────────

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const serverSource = fs.readFileSync(path.join(root, 'server.js'), 'utf8');

const client = require('../src/core/syncConfirm.ts');

/** Pulls `const NAME = <int>;` out of server.js, asserting it appears exactly once. */
function serverConstant(name) {
	const matches = serverSource.match(new RegExp(`^const ${name} = (\\d+);$`, 'gm'));
	assert.ok(matches, `server.js declares no top-level \`const ${name} = <int>;\``);
	assert.equal(matches.length, 1, `server.js declares ${name} ${matches.length} times`);
	return Number(matches[0].match(/(\d+);$/)[1]);
}

describe('sync-confirm protocol constants agree across the CJS/ESM boundary', () => {
	it('the request message type matches', () => {
		assert.equal(serverConstant('MESSAGE_SYNC_CONFIRM_REQUEST'), client.SYNC_CONFIRM_REQUEST_MESSAGE_TYPE);
	});

	it('the reply message type matches', () => {
		assert.equal(serverConstant('MESSAGE_SYNC_CONFIRM_STATE'), client.SYNC_CONFIRM_STATE_MESSAGE_TYPE);
	});

	it('the read-only flag bit matches', () => {
		assert.equal(serverConstant('SYNC_CONFIRM_FLAG_READ_ONLY'), client.SYNC_CONFIRM_FLAG_READ_ONLY);
	});

	it('neither type collides with the ones y-websocket already uses', () => {
		// 0-3 are messageSync, messageAwareness, messageAuth and messageQueryAwareness. Reading
		// them off the library rather than restating them means a future y-websocket that adds a
		// type fails here instead of in the field.
		const yWebsocket = require('y-websocket');
		const taken = new Set([
			yWebsocket.messageSync,
			yWebsocket.messageAwareness,
			yWebsocket.messageAuth,
			yWebsocket.messageQueryAwareness,
		]);
		assert.equal(taken.has(client.SYNC_CONFIRM_REQUEST_MESSAGE_TYPE), false);
		assert.equal(taken.has(client.SYNC_CONFIRM_STATE_MESSAGE_TYPE), false);
	});

	it('the repair frame still uses the library\'s own sync and update types', () => {
		// syncConfirm.ts redeclares messageSync locally to stay out of the provider's import
		// graph. That is only safe while the value it copied is still correct, so pin both ends
		// of the repair frame against the libraries themselves.
		const yWebsocket = require('y-websocket');
		const syncProtocol = require('y-protocols/sync');
		const frame = client.encodeSyncRepairUpdate(new Uint8Array([0, 0]));
		assert.equal(frame[0], yWebsocket.messageSync);
		assert.equal(frame[1], syncProtocol.messageYjsUpdate);
	});

	it('server.js answers the request and never leaves the client waiting', () => {
		// A reply has to be written and SENT. An earlier draft built the frame into the encoder
		// the surrounding MESSAGE_SYNC case uses, which is only flushed inside that case — so the
		// reply was assembled and silently dropped. Cheap to assert, invisible otherwise.
		assert.match(serverSource, /case MESSAGE_SYNC_CONFIRM_REQUEST:/);
		assert.match(serverSource, /writeVarUint\(confirmEncoder, MESSAGE_SYNC_CONFIRM_STATE\)/);
		assert.match(serverSource, /sendRoleAware\(doc, conn, encoding\.toUint8Array\(confirmEncoder\)\)/);
	});

	it('server.js answers from the LIVE doc, not from the persisted state vector', () => {
		// The persisted Document.stateVector trails the live doc by up to the 5s trailing
        // debounce in YjsPersistenceAdapter. Answering from it would under-report what the
		// server holds, so a client would keep repairing work that had already arrived.
		assert.match(serverSource, /writeVarUint8Array\(confirmEncoder, Y\.encodeStateVector\(doc\)\)/);
	});
});
