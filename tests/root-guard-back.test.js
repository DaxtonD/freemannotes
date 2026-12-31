'use strict';

// The installed app keeps a "root guard" entry at the bottom of its history, so Back at the top of the
// app asks before quitting instead of closing it. goBackIfOverlayHistory (App.tsx) closes a window by
// stepping back one entry, and it used to treat the guard as a window too: anything that closed
// "whatever's open" with nothing open, such as accepting a workspace invitation from the bell (the
// workspace switch closes the sidebar whether it's open or not), stepped back over the guard and got
// "Press back again to exit". App.tsx can't be loaded here, so the lines themselves.
//
// Run individually:  node --test tests/root-guard-back.test.js

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '..', 'src', 'App.tsx'), 'utf8');

function bodyOf(name) {
	const start = app.indexOf(`const ${name} = React.useCallback(`);
	assert.ok(start >= 0, `${name} is still in App.tsx`);
	const end = app.indexOf('}, [', start);
	return app.slice(start, end);
}

describe('stepping back to close something', () => {
	it('never steps back over the root guard, and checks before it steps back at all', () => {
		const body = bodyOf('goBackIfOverlayHistory');
		const guardCheck = body.indexOf(".kind === 'root'");
		const stepBack = body.indexOf('window.history.back()');
		assert.ok(guardCheck >= 0, 'the root guard is recognised');
		assert.ok(stepBack >= 0);
		assert.ok(guardCheck < stepBack, 'and refused before any history.back()');
		assert.match(body.slice(guardCheck, stepBack), /return false;/, 'refusing means the caller closes its window directly');
	});

	it('the root guard is the only thing written with kind root', () => {
		const writes = app.match(/kind: 'root'/g) || [];
		assert.equal(writes.length, 2, 'the cold-start deep-link guard and ensureRootGuard');
		const ensure = app.slice(app.indexOf('const ensureRootGuard = () => {'), app.indexOf('const ensureRootGuard = () => {') + 500);
		assert.match(ensure, /snapshot: EMPTY_OVERLAY_SNAPSHOT,\s*kind: 'root'/);
	});
});
