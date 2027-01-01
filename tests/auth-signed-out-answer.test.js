'use strict';

// Signed out means signed out, offline too (attack review H3, 2026-12-28).
//
// The device keeps who was signed in (src/core/authCache.ts) so it can start without a connection.
// When the server said the device was signed out (a password change elsewhere, Sign out other
// devices, removed in Preferences > Encryption), that cache stayed, and the next start with no
// connection restored the session from it and opened everything, encrypted workspaces included.
// Now the server's own answer clears it. A page from something in between (a Cloudflare challenge
// is a 403 in HTML) doesn't count: that isn't the server saying anything.
//
// Run individually:  node --test tests/auth-signed-out-answer.test.js

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { saysSignedOut } = require('../src/core/authCache.ts');

const JSON_TYPE = 'application/json; charset=utf-8';

describe("the server's own answer", () => {
	it('a JSON 401 or 403 says signed out', () => {
		assert.equal(saysSignedOut({ status: 401, contentType: JSON_TYPE, userId: null }), true);
		assert.equal(saysSignedOut({ status: 403, contentType: JSON_TYPE, userId: null }), true);
	});

	it('a JSON answer with nobody in it says signed out (signed out elsewhere)', () => {
		assert.equal(saysSignedOut({ status: 200, contentType: JSON_TYPE, userId: null }), true);
		assert.equal(saysSignedOut({ status: 200, contentType: 'Application/JSON', userId: '' }), true);
	});

	it('someone signed in does not', () => {
		assert.equal(saysSignedOut({ status: 200, contentType: JSON_TYPE, userId: 'u1' }), false);
	});
});

describe('what does not count', () => {
	it("a Cloudflare challenge or a proxy's page: HTML, whatever the status", () => {
		assert.equal(saysSignedOut({ status: 403, contentType: 'text/html; charset=UTF-8', userId: null }), false);
		assert.equal(saysSignedOut({ status: 401, contentType: 'text/html', userId: null }), false);
		assert.equal(saysSignedOut({ status: 200, contentType: '', userId: null }), false);
	});

	it('a server that is down or failing: that is offline, not signed out', () => {
		for (const status of [500, 502, 503, 504, 429]) assert.equal(saysSignedOut({ status, contentType: JSON_TYPE, userId: null }), false, String(status));
	});
});

describe('App acts on it', () => {
	// probeSession lives in App.tsx, which can't be loaded here; this keeps both of its signed-out
	// branches clearing the cache, so a rewrite of either can't quietly drop it.
	const app = fs.readFileSync(path.join(__dirname, '..', 'src', 'App.tsx'), 'utf8');
	const probe = app.slice(app.indexOf('const probeSession = React.useCallback('), app.indexOf("manager.setWebsocketEnabled(false, 'probeSession#2');"));

	it('both of the probe\'s signed-out branches clear the cache', () => {
		const clears = probe.match(/if \(saysSignedOut\(\{ status: res\.status, contentType, userId: null \}\)\) clearAuthCache\(\);/g) ?? [];
		assert.equal(clears.length, 2);
	});
});
