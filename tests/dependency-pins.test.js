'use strict';

// Two libraries are held above versions with published HIGH advisories, and both holds live in
// package.json's `overrides` or in a version range, where nothing explains them and an `npm update`
// or a tidy-up can quietly undo them. So this reads what the lockfile will actually install and fails
// if ANY copy slips back. CONTRIBUTING, "Local Setup", has the why for each.
//
// - ws: every live connection to the server goes through it (the /yjs and /ws/metadata sockets).
//   8.23.4 / 6.2.9 fix four denial-of-service advisories, one of them a crash from a single bad frame.
// - domutils: linkedom (under the link-preview article extractor) still asks for htmlparser2 10,
//   which brings domutils 3, whose deeply-nested-document advisories are quadratic time and stack
//   overflows. Link previews parse pages from any address someone pastes.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

/** Every copy of a package the lockfile installs, as [path, version]. */
function copiesOf(name) {
	return Object.entries(lock.packages || {})
		.filter(([key]) => key === `node_modules/${name}` || key.endsWith(`/node_modules/${name}`))
		.map(([key, entry]) => [key, entry.version]);
}

/** -1, 0 or 1, comparing plain x.y.z versions. */
function compare(a, b) {
	const pa = String(a).split('.').map((part) => Number.parseInt(part, 10) || 0);
	const pb = String(b).split('.').map((part) => Number.parseInt(part, 10) || 0);
	for (let i = 0; i < 3; i += 1) {
		if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
	}
	return 0;
}

test('every copy of ws is a patched one', () => {
	const copies = copiesOf('ws');
	assert.ok(copies.length > 0, 'the lockfile has no ws at all, which means this test is reading the wrong file');
	for (const [where, version] of copies) {
		const major = Number.parseInt(version, 10);
		const floor = major === 6 ? '6.2.9' : major === 8 ? '8.23.4' : null;
		assert.ok(floor, `${where} is ws ${version}: a major version this test doesn't know the patched floor for`);
		assert.ok(compare(version, floor) >= 0, `${where} is ws ${version}, below the patched ${floor}`);
	}
});

test('every copy of domutils is 4.1.2 or newer', () => {
	const copies = copiesOf('domutils');
	assert.ok(copies.length > 0, 'the lockfile has no domutils at all, which means this test is reading the wrong file');
	for (const [where, version] of copies) {
		assert.ok(compare(version, '4.1.2') >= 0, `${where} is domutils ${version}, below the patched 4.1.2`);
	}
});

test('the overrides that hold them are still in package.json', () => {
	assert.equal(manifest.overrides?.['y-websocket']?.ws, '^6.2.9');
	assert.equal(manifest.overrides?.domutils, '^4.1.2');
	assert.match(manifest.dependencies.ws, /^\^8\.23\.4$|^\^8\.(2[4-9]|[3-9]\d)/);
});
