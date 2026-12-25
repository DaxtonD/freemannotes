'use strict';

// Only our own pages may open a live connection. Another app on the same domain counts as the same
// "site" to the browser, so the cookie would go along; Origin says which page asked.

const test = require('node:test');
const assert = require('node:assert/strict');
const { isOwnOrigin } = require('../server/socketOrigin');

const req = (headers) => ({ headers });

test('our own page, however the address reached us', () => {
	assert.equal(isOwnOrigin(req({ origin: 'https://notes.example.com', host: 'notes.example.com' }), ''), true);
	assert.equal(isOwnOrigin(req({ origin: 'http://192.168.1.20:27015', host: '192.168.1.20:27015' }), ''), true);
	// A proxy that rewrites Host but says where the visitor went.
	assert.equal(isOwnOrigin(req({ origin: 'https://notes.example.com', host: 'freemannotes:27015', 'x-forwarded-host': 'notes.example.com' }), ''), true);
	// One that rewrites Host and says nothing: APP_URL settles it.
	assert.equal(isOwnOrigin(req({ origin: 'https://notes.example.com', host: '10.0.0.5:27015' }), 'https://notes.example.com'), true);
	// Dev: Vite rewrites both to the server's own address.
	assert.equal(isOwnOrigin(req({ origin: 'http://localhost:27015', host: 'localhost:27015' }), ''), true);
});

test('another site, a sibling on the same domain included, is refused', () => {
	assert.equal(isOwnOrigin(req({ origin: 'https://photos.example.com', host: 'notes.example.com' }), 'https://notes.example.com'), false);
	assert.equal(isOwnOrigin(req({ origin: 'https://evil.example', host: 'notes.example.com' }), ''), false);
	assert.equal(isOwnOrigin(req({ origin: 'https://notes.example.com.evil.example', host: 'notes.example.com' }), ''), false);
	assert.equal(isOwnOrigin(req({ origin: 'null', host: 'notes.example.com' }), ''), false);
	assert.equal(isOwnOrigin(req({ origin: 'https://notes.example.com:8443', host: 'notes.example.com' }), ''), false, 'another port is another origin');
});

test('no Origin at all is not a page, so there is nothing cross-site to stop', () => {
	assert.equal(isOwnOrigin(req({ host: 'notes.example.com' }), ''), true);
});
