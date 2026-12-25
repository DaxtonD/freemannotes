'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { resolveStaticPath } = require('../server/staticPath');

// Which file a request path may serve from the build folder: one inside it, and never one beside it.

const DIST = path.resolve('/srv/app/dist');

test('files inside the build folder are served', () => {
	assert.equal(resolveStaticPath(DIST, '/index.html'), path.join(DIST, 'index.html'));
	assert.equal(resolveStaticPath(DIST, '/assets/app.js?v=1'), path.join(DIST, 'assets', 'app.js'));
	assert.equal(resolveStaticPath(DIST, '/'), DIST);
	assert.equal(resolveStaticPath(DIST, '/a%20b.png'), path.join(DIST, 'a b.png'));
});

test('a folder beside it whose name starts the same way is not', () => {
	assert.equal(resolveStaticPath(DIST, '/..%2fdist-old/secret.txt'), null);
	assert.equal(resolveStaticPath(DIST, '/../dist2/x'), null);
});

test('climbing out is not', () => {
	assert.equal(resolveStaticPath(DIST, '/../package.json'), null);
	assert.equal(resolveStaticPath(DIST, '/..%2f..%2fetc%2fpasswd'), null);
});

test('a broken escape or a NUL names nothing, without throwing', () => {
	assert.equal(resolveStaticPath(DIST, '/%E0%A4%A'), null);
	assert.equal(resolveStaticPath(DIST, '/index.html%00.png'), null);
});
