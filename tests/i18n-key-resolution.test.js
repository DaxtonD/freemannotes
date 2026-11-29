'use strict';

// `tests/locale-parity.test.js` checks that the three copy sources agree with EACH OTHER. It
// cannot see the other half of the problem: whether the keys the code actually asks for exist at
// all. They disagreed, and nothing noticed.
//
// `t()` resolves locale → FALLBACK_MESSAGES → **the key string itself** (src/core/i18n.tsx), so a
// typo'd or renamed key never throws. It renders as `note.addReminder`, in the UI, forever. That
// one shipped: the note card's reminder button carried `aria-label="note.addReminder"`, which a
// screen reader reads out loud, because the key in en.json is `noteMenu.addReminder` and the call
// site asked for `note.addReminder`. Nobody spotted it for however long, since the button is an
// icon and the broken text only exists in a tooltip and an accessible name.
//
// Two different failures, so two different bars:
//
//   HARD BREAK  — resolves nowhere. The user sees a raw dotted key. Always a bug, asserted at zero.
//   fallback-only — lives in FALLBACK_MESSAGES but in neither locale file. English renders fine, so
//                   it is invisible to us, but es.json has no entry to translate and never will,
//                   so Spanish users get English. Baselined, and the baseline may only shrink.
//
// The baseline approach is the same one `scripts/verify.cjs` uses for tsc errors, for the same
// reason: 32 of these already existed, blocking the suite on them helps nobody, and letting a
// 33rd slip in unnoticed is what got us here.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const srcDir = path.join(root, 'src');

const en = JSON.parse(fs.readFileSync(path.join(srcDir, 'locales', 'en.json'), 'utf8'));

/**
 * FALLBACK_MESSAGES lives inside a .tsx that imports React, so it cannot simply be required here
 * (see CONTRIBUTING.md on ESM-only deps breaking `ts-node` requires). Slicing out the object
 * literal and evaluating it is unlovely but it reads the real source of truth, which a
 * transcribed copy would not.
 */
function readFallbackMessages() {
	const source = fs.readFileSync(path.join(srcDir, 'core', 'i18n.tsx'), 'utf8');
	const declIdx = source.indexOf('const FALLBACK_MESSAGES');
	assert.notEqual(declIdx, -1, 'FALLBACK_MESSAGES has been renamed or removed from i18n.tsx');

	const openIdx = source.indexOf('{', declIdx);
	let depth = 0;
	let closeIdx = -1;
	for (let i = openIdx; i < source.length; i += 1) {
		if (source[i] === '{') depth += 1;
		else if (source[i] === '}') {
			depth -= 1;
			if (depth === 0) {
				closeIdx = i;
				break;
			}
		}
	}
	assert.notEqual(closeIdx, -1, 'could not find the end of the FALLBACK_MESSAGES object literal');
	return vm.runInNewContext(`(${source.slice(openIdx, closeIdx + 1)})`);
}

function resolveKey(dictionary, dottedKey) {
	return dottedKey
		.split('.')
		.reduce((acc, part) => (acc && typeof acc === 'object' && part in acc ? acc[part] : undefined), dictionary);
}

function collectSourceFiles(dir, found = []) {
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			// locales/ holds the copy itself, not callers.
			if (entry.name !== 'locales') collectSourceFiles(full, found);
		} else if (/\.(ts|tsx)$/.test(entry.name)) {
			found.push(full);
		}
	}
	return found;
}

/**
 * Only literal dotted keys. `t(someVariable)` and `t(`a.${b}`)` cannot be checked without running
 * the app, and pretending otherwise would give false confidence — a template-literal key is
 * exactly as capable of being wrong, it just is not findable this way.
 */
const LITERAL_T_CALL = /\bt\(\s*(['"])([A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)+)\1/g;

function scanCallSites() {
	const fallback = readFallbackMessages();
	const hardBreaks = new Map();
	const fallbackOnly = new Set();
	let checked = 0;

	for (const file of collectSourceFiles(srcDir)) {
		const text = fs.readFileSync(file, 'utf8');
		LITERAL_T_CALL.lastIndex = 0;
		let match;
		while ((match = LITERAL_T_CALL.exec(text)) !== null) {
			const key = match[2];
			checked += 1;
			if (typeof resolveKey(en, key) === 'string') continue;

			if (typeof resolveKey(fallback, key) === 'string') {
				fallbackOnly.add(key);
				continue;
			}

			const line = text.slice(0, match.index).split('\n').length;
			if (!hardBreaks.has(key)) hardBreaks.set(key, []);
			hardBreaks.get(key).push(`${path.relative(root, file)}:${line}`);
		}
	}

	return { checked, hardBreaks, fallbackOnly };
}

/**
 * Keys that render English for everyone because they exist only in FALLBACK_MESSAGES. Every one of
 * these is a string a Spanish user cannot be shown in Spanish. Fix them by adding the key to BOTH
 * locale files and deleting the line from this list — the test enforces that the list only ever
 * gets shorter.
 */
const FALLBACK_ONLY_BASELINE = [
	'app.addNewDrawing',
	'app.chooseView',
	'app.viewBubble',
	'app.viewCard',
	'app.viewDetailedList',
	'app.viewInbox',
	'app.viewList',
	'attachments.chipLabel',
	'editors.decrementCountItem',
	'editors.incrementCountItem',
	'editors.makeCountItem',
	'editors.removeCountItem',
	'media.cameraFlash',
	'media.cameraFlashUnavailable',
	'media.cameraLenses',
	'media.cameraPermissionDenied',
	'media.cameraStarting',
	'media.cameraUnavailable',
	'media.cameraZoom',
	'media.cameraZoomUnavailable',
	'media.cancelCamera',
	'media.capturePhoto',
	'media.capturingPhoto',
	'media.takePhoto',
	'share.duplicateCollaborator',
	'share.generateNew',
	'workspace.moveNoteWarningCollection',
	'workspace.moveNoteWarningCollectionNamed',
	'workspace.moveNoteWarningDescription',
	'workspace.moveNoteWarningLabelsCount',
	'workspace.moveNoteWarningLabelsNamed',
	'workspace.moveNoteWarningTitle',
];

describe('i18n key resolution', () => {
	it('scans a meaningful number of call sites', () => {
		const { checked } = scanCallSites();
		// A guard on the guard. If a refactor changes how `t` is called or imported, this regex
		// could quietly match nothing and the whole file would pass by doing no work at all.
		assert.ok(checked > 1000, `expected to find over 1000 literal t() keys, found ${checked}`);
	});

	it('every literal t() key resolves somewhere', () => {
		const { hardBreaks } = scanCallSites();
		const report = [...hardBreaks]
			.sort()
			.map(([key, sites]) => `  ${key}\n      ${sites.join('\n      ')}`)
			.join('\n');

		assert.equal(
			hardBreaks.size,
			0,
			`${hardBreaks.size} key(s) resolve in neither en.json nor FALLBACK_MESSAGES, so the raw ` +
				`key string is rendered to the user:\n${report}\n\n` +
				'Add the key to src/locales/en.json, src/locales/es.json AND FALLBACK_MESSAGES in ' +
				'src/core/i18n.tsx, or correct the call site to use the key that already exists.',
		);
	});

	it('no new fallback-only keys, and the baseline only shrinks', () => {
		const { fallbackOnly } = scanCallSites();
		const baseline = new Set(FALLBACK_ONLY_BASELINE);

		const added = [...fallbackOnly].filter((key) => !baseline.has(key)).sort();
		assert.deepEqual(
			added,
			[],
			`new key(s) present in FALLBACK_MESSAGES but missing from the locale files:\n  ${added.join(
				'\n  ',
			)}\nSpanish users would see English. Add them to src/locales/en.json and es.json.`,
		);

		const fixed = [...baseline].filter((key) => !fallbackOnly.has(key)).sort();
		assert.deepEqual(
			fixed,
			[],
			`these keys are no longer fallback-only — nice. Delete them from ` +
				`FALLBACK_ONLY_BASELINE in this file so the gain is locked in:\n  ${fixed.join('\n  ')}`,
		);
	});
});
