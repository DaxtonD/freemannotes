'use strict';

// "Your theme" (src/core/customTheme.ts): colours someone picks, kept on this device only. Four make
// the other nine; only #rrggbb ever reaches a CSS variable; a device without the colours (cleared
// browser data, or told "custom" by the server) falls back to a built-in theme.
//
// Run individually:  node --test tests/custom-theme.test.js

require('ts-node/register/transpile-only');

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const store = new Map();
const fakeStorage = {
	getItem: (key) => (store.has(key) ? store.get(key) : null),
	setItem: (key, value) => { store.set(key, String(value)); },
	removeItem: (key) => { store.delete(key); },
};
globalThis.localStorage = fakeStorage;
globalThis.window = { localStorage: fakeStorage, matchMedia: () => ({ matches: false }), navigator: { userAgent: '' } };

const custom = require('../src/core/customTheme.ts');
const theme = require('../src/core/theme.ts');

const BASE = { '--color-app-bg': '#101418', '--color-surface': '#1a2028', '--color-text': '#e8e6e3', '--color-accent': '#ff9e64' };

beforeEach(() => store.clear());

describe('making a theme from four colours', () => {
	it('keeps the four and works out the other nine, every one a plain colour', () => {
		const colors = custom.deriveCustomTheme(BASE);
		assert.deepEqual(Object.keys(colors).sort(), [...custom.CUSTOM_THEME_KEYS].sort());
		for (const key of custom.CUSTOM_THEME_KEYS) assert.ok(custom.isHexColor(colors[key]), `${key}: ${colors[key]}`);
		for (const [key, value] of Object.entries(BASE)) assert.equal(colors[key], value);
		assert.equal(colors['--color-input-bg'], BASE['--color-app-bg']);
		assert.equal(colors['--color-outline'], BASE['--color-accent']);
		assert.notEqual(colors['--color-surface-2'], BASE['--color-surface'], 'raised panels stand off the cards');
	});

	it('the backdrop behind windows is the only colour applied see-through', () => {
		const variables = custom.customThemeVariables(custom.deriveCustomTheme(BASE));
		assert.equal(variables['--color-overlay'], 'rgba(0, 0, 0, 0.55)');
		assert.equal(variables['--color-app-bg'], BASE['--color-app-bg']);
	});

	it('says when the text would be hard to read, on the background or on the cards', () => {
		assert.equal(custom.isCustomThemeHardToRead(custom.deriveCustomTheme(BASE)), false);
		assert.equal(custom.isCustomThemeHardToRead(custom.deriveCustomTheme({ ...BASE, '--color-text': '#20262e' })), true);
		assert.equal(custom.isCustomThemeHardToRead(custom.deriveCustomTheme({ ...BASE, '--color-surface': '#d0d0d0' })), true, 'fine on the background, not on the cards');
		assert.equal(custom.isCustomThemeLight(custom.deriveCustomTheme(BASE)), false);
		assert.equal(custom.isCustomThemeLight(custom.CUSTOM_THEME_LIGHT_START), true);
	});

	it('starts from a built-in theme with its own colours where they are plain, worked out where not', () => {
		const from = custom.customThemeFromVariables({ ...BASE, '--color-border': 'rgba(0, 0, 0, 0.12)', '--color-surface-2': '#222a33' });
		assert.equal(from['--color-surface-2'], '#222a33', 'its own raised panels');
		assert.ok(custom.isHexColor(from['--color-border']), 'an rgba border is worked out instead');
		assert.equal(custom.customThemeFromVariables({ ...BASE, '--color-app-bg': 'rgb(1, 2, 3)' }), null);
	});
});

describe('keeping it on this device', () => {
	it('saves and reads back a full set, and refuses anything that is not a colour', () => {
		const colors = custom.deriveCustomTheme(BASE);
		assert.equal(custom.writeCustomTheme(colors), true);
		assert.ok(custom.sameCustomTheme(custom.readCustomTheme(), colors));
		assert.equal(custom.writeCustomTheme({ ...colors, '--color-text': 'red' }), false);
		assert.equal(custom.writeCustomTheme({ ...colors, '--color-text': '#fff;background:url(x)' }), false);
	});

	it('ignores a stored set with one bad colour or one missing, rather than half-applying it', () => {
		const colors = custom.deriveCustomTheme(BASE);
		store.set('freemannotes.customTheme.v1', JSON.stringify({ ...colors, '--color-accent': 'expression(alert(1))' }));
		assert.equal(custom.readCustomTheme(), null);
		const missing = { ...colors };
		delete missing['--color-overlay'];
		store.set('freemannotes.customTheme.v1', JSON.stringify(missing));
		assert.equal(custom.readCustomTheme(), null);
		store.set('freemannotes.customTheme.v1', 'not json');
		assert.equal(custom.readCustomTheme(), null);
	});

	it('says it was not saved when the browser refuses to store it', () => {
		const original = fakeStorage.setItem;
		fakeStorage.setItem = () => { throw new Error('QuotaExceededError'); };
		try {
			assert.equal(custom.writeCustomTheme(custom.deriveCustomTheme(BASE)), false);
		} finally {
			fakeStorage.setItem = original;
		}
	});
});

describe('"Your theme" among the themes', () => {
	it('is drawn from the saved colours while they are here', () => {
		custom.writeCustomTheme(custom.deriveCustomTheme(BASE));
		const drawn = theme.getTheme(custom.CUSTOM_THEME_ID);
		assert.equal(drawn.id, 'custom');
		assert.equal(drawn.variables['--color-accent'], BASE['--color-accent']);
		assert.equal(theme.isUsableThemeId('custom'), true);
		assert.equal(theme.isLightTheme('custom'), false);
	});

	it('falls back to a built-in theme on a device without the colours, wherever "custom" came from', () => {
		const drawn = theme.getTheme('custom');
		assert.notEqual(drawn.id, 'custom');
		assert.equal(theme.isUsableThemeId('custom'), false, 'the server or a pending sync saying "custom" is not taken');
		store.set('freemannotes.theme', 'custom');
		assert.notEqual(theme.getStoredThemeId(), 'custom');
		store.set('freemannotes.themeByUser.v1', JSON.stringify({ themes: { u1: 'custom' } }));
		assert.notEqual(theme.getStoredThemeIdForUser('u1'), 'custom');
		assert.equal(theme.isUsableThemeId('dark'), true);
		assert.equal(theme.isUsableThemeId('no-such-theme'), false);
	});

	it('App takes "Your theme" from the server or a pending sync, and Appearance puts the real theme back if not saved', () => {
		const app = fs.readFileSync(path.join(__dirname, '..', 'src', 'App.tsx'), 'utf8');
		assert.ok(app.includes('if (pendingTheme && isUsableThemeId(pendingTheme)) {'));
		assert.ok(app.includes('if (pref.theme && isUsableThemeId(pref.theme)) {'));
		assert.equal(app.includes('THEMES.some((theme) => theme.id === pref.theme)'), false, 'the old check would throw "Your theme" away');
		const appearance = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'Preferences', 'AppearanceModal.tsx'), 'utf8');
		assert.ok(appearance.includes('applyTheme(themeIdRef.current);'), 'leaving without saving puts the real theme back');
		assert.ok(appearance.includes('requestAnimationFrame(() => previewCustomTheme(customDraft))'), 'previewed at most once a frame');
		assert.ok(appearance.includes('if (!writeCustomTheme(customDraft)) {'), 'a save the browser refused is said, not assumed');
	});
});
