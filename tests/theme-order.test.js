'use strict';

// Appearance lists each theme family lightest first, by how light the app background actually is
// (src/core/theme.ts sortThemesLightestFirst). They used to come in whatever order each family was
// defined in: Catppuccin light to dark, Gruvbox dark to light, Earth and Nord mixed.
//
// Run individually:  node --test tests/theme-order.test.js

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { THEMES, getThemeBackgroundLuminance, sortThemesLightestFirst } = require('../src/core/theme.ts');

const family = (id) => (id.startsWith('earth-') ? 'earth' : id.startsWith('nord') ? 'nord' : id.split('-')[0]);

describe('the order of the themes in Appearance', () => {
	it('every family runs from its lightest background to its darkest', () => {
		const families = new Map();
		for (const theme of THEMES) {
			const key = family(theme.id);
			if (!families.has(key)) families.set(key, []);
			families.get(key).push(theme);
		}
		for (const [key, themes] of families) {
			const sorted = sortThemesLightestFirst(themes);
			assert.equal(sorted.length, themes.length);
			for (let i = 1; i < sorted.length; i += 1) {
				assert.ok(getThemeBackgroundLuminance(sorted[i - 1].id) >= getThemeBackgroundLuminance(sorted[i].id), `${key}: ${sorted[i - 1].id} before ${sorted[i].id}`);
			}
		}
	});

	it('the accents of one variant keep the order they were defined in', () => {
		const gruvbox = THEMES.filter((theme) => theme.id.startsWith('gruvbox-'));
		const sorted = sortThemesLightestFirst(gruvbox).map((theme) => theme.id);
		const darkHard = sorted.filter((id) => id.startsWith('gruvbox-dark-hard-'));
		assert.deepEqual(darkHard, gruvbox.map((theme) => theme.id).filter((id) => id.startsWith('gruvbox-dark-hard-')));
		assert.ok(sorted[0].startsWith('gruvbox-light-'), 'a light one first');
		assert.ok(sorted.at(-1).startsWith('gruvbox-dark-hard-'), 'the hardest dark last');
	});

	it('reads every theme\'s background (none falls back to 0 and sinks to the bottom unnoticed)', () => {
		for (const theme of THEMES) assert.ok(getThemeBackgroundLuminance(theme.id) > 0, theme.id);
	});

	it('Appearance uses it, and brings the chosen theme into view without a tap ever scrolling the list', () => {
		const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'Preferences', 'AppearanceModal.tsx'), 'utf8');
		assert.ok(source.includes('return sortThemesLightestFirst(props.themeOptions.filter('));
		assert.ok(source.includes('}, [props.isOpen, activePane, category]);'), 'runs on opening and on switching family, not on a theme change');
		assert.ok(source.includes('ref={themeListRef}'));
	});
});
