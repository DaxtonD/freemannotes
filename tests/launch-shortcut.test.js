'use strict';

// Home-screen shortcuts: long-press the icon, land in a new note. The manifest's four urls and the
// hook that reads them have to agree, or a shortcut quietly opens the grid and nothing else.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { bundleClient } = require('../scripts/testing/bundleClient.cjs');

const app = bundleClient(`
	export { readLaunchShortcut, stripLaunchShortcut } from './src/core/useLaunchShortcut';
`);

describe('launch shortcuts', () => {
	it('reads each of the four shortcuts and nothing else', () => {
		assert.equal(app.readLaunchShortcut('?shortcut=new-note'), 'new-note');
		assert.equal(app.readLaunchShortcut('?shortcut=new-checklist'), 'new-checklist');
		assert.equal(app.readLaunchShortcut('?shortcut=new-drawing'), 'new-drawing');
		assert.equal(app.readLaunchShortcut('?shortcut=quick-reminder'), 'quick-reminder');
		assert.equal(app.readLaunchShortcut('?shortcut=delete-everything'), null);
		assert.equal(app.readLaunchShortcut(''), null);
	});

	it('takes the shortcut out of the address and keeps the rest', () => {
		assert.equal(app.stripLaunchShortcut('https://x.test/?shortcut=new-note'), '/');
		assert.equal(app.stripLaunchShortcut('https://x.test/?syncDiag=1&shortcut=new-note#a'), '/?syncDiag=1#a');
	});

	it('every manifest shortcut is one the app knows how to open', () => {
		const config = fs.readFileSync(path.join(__dirname, '..', 'vite.config.ts'), 'utf8');
		const urls = [...config.matchAll(/url: '(\/\?shortcut=[a-z-]+)'/g)].map((match) => match[1]);
		assert.equal(urls.length, 4);
		for (const url of urls) assert.notEqual(app.readLaunchShortcut(url.slice(1)), null, url);
	});
});
