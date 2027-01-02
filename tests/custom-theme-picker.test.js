'use strict';

// Your theme's rows (src/components/Preferences/CustomThemeEditor.tsx). Each colour is a hex field
// you can paste into and a swatch that opens the app's own picker. Never the browser's colour box:
// that box isn't part of the page, so on a desktop the click that closed it landed beside the
// Appearance window and closed that too, and on a phone it didn't open on the colour already there.
//
// Run individually:  node --test tests/custom-theme-picker.test.js

require('ts-node/register/transpile-only');

const classNames = new Proxy({}, { get: (_target, key) => (key === '__esModule' ? true : key === 'default' ? classNames : String(key)) });
require.extensions['.css'] = (module) => {
	module.exports = classNames;
};

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const en = require('../src/locales/en.json');
const custom = require('../src/core/customTheme.ts');
const { CustomThemeEditor, customThemeLabelKey } = require('../src/components/Preferences/CustomThemeEditor.tsx');

const t = (key) => key.split('.').reduce((node, part) => (node && typeof node === 'object' ? node[part] : undefined), en) ?? key;
const draft = custom.deriveCustomTheme({
	'--color-app-bg': '#101418',
	'--color-surface': '#1a2028',
	'--color-text': '#e8e6e3',
	'--color-accent': '#ff9e64',
});

function render(advanced) {
	const noop = () => {};
	return renderToStaticMarkup(React.createElement(CustomThemeEditor, {
		t,
		draft,
		advanced,
		onAdvancedChange: noop,
		onBaseColorChange: noop,
		onDerivedColorChange: noop,
		onOpenPicker: noop,
		onStartFrom: noop,
		onUndo: noop,
		canUndo: false,
		onSave: noop,
		canSave: false,
		status: null,
	}));
}

describe('Your theme rows', () => {
	it('never uses the browser colour box', () => {
		assert.ok(!/type="color"/.test(render(false)));
		assert.ok(!/type="color"/.test(render(true)));
	});

	it('shows each colour as a hex field you can type in, named after the colour', () => {
		const html = render(false);
		for (const key of custom.CUSTOM_THEME_BASE_KEYS) {
			const name = t(customThemeLabelKey(key));
			assert.ok(html.includes(`value="${draft[key].toUpperCase()}"`), `${key} hex shown`);
			assert.ok(html.includes(`aria-label="${name}, hex value"`), `${key} field named`);
			assert.ok(html.includes(`aria-label="Change ${name}"`), `${key} swatch named`);
		}
		assert.equal((html.match(/type="text"/g) ?? []).length, custom.CUSTOM_THEME_BASE_KEYS.length);
	});

	it('shows all thirteen with Show every colour, the four first', () => {
		const html = render(true);
		assert.equal((html.match(/type="text"/g) ?? []).length, custom.CUSTOM_THEME_KEYS.length);
		const order = [...custom.CUSTOM_THEME_BASE_KEYS, ...custom.CUSTOM_THEME_DERIVED_KEYS]
			.map((key) => html.indexOf(`aria-label="Change ${t(customThemeLabelKey(key))}"`));
		assert.deepEqual([...order].sort((a, b) => a - b), order, 'rows in the order the picker arrows go through');
	});

	it('shows the sample window only for the nine colours the grid does not show', () => {
		const { needsThemeSample } = require('../src/components/Preferences/CustomThemeSample.tsx');
		for (const key of custom.CUSTOM_THEME_BASE_KEYS) assert.equal(needsThemeSample(key), false, key);
		for (const key of custom.CUSTOM_THEME_DERIVED_KEYS) assert.equal(needsThemeSample(key), true, key);
	});

	it('labels each part of the sample with the name of its colour', () => {
		const { ThemeSample } = require('../src/components/Preferences/CustomThemeSample.tsx');
		const html = renderToStaticMarkup(React.createElement(ThemeSample, { t }));
		for (const key of ['prefs.customThemeSampleTitle', 'prefs.customThemeTextMuted', 'prefs.customThemeInputText', 'prefs.customThemeButtonText', 'prefs.customThemeSurface2']) {
			assert.ok(html.includes(`>${t(key)}<`), key);
		}
		assert.ok(html.includes('aria-hidden="true"'), 'decoration only: screen readers get the picker, not the sample');
	});

	it('paints each swatch in its colour', () => {
		const html = render(false);
		for (const key of custom.CUSTOM_THEME_BASE_KEYS) assert.ok(html.includes(`background-color:${draft[key]}`), key);
	});
});
