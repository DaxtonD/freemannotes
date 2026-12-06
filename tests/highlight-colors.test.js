'use strict';

// Readable highlights and colour picking (src/core/highlightColors.ts, colorContrast.ts,
// bubbleWorkspaceColors.ts, components/ColorPicker/hsv.ts).
//
// The bug these pin down: highlight presets were see-through tints that left the text colour to
// inherit, so what you read was the note's ink over the tint over whatever the note colour was.
// Measured before the fix across all 235 themes x 30 note colours: under 4.5:1 in 39% of cases,
// under 3:1 in 2,753, worst 2.28 (yellow on a red note, Everforest dark medium). Now every
// highlight carries its own ink, measured against the highlight itself, so the note underneath
// can't matter; these check that ink on every theme and across the whole colour space.
//
// Run individually:  node --test tests/highlight-colors.test.js

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { THEMES, isLightTheme } = require('../src/core/theme.ts');
const { contrastRatio, normalizeHexColor, parseColor, readableTextColor, toHex } = require('../src/core/colorContrast.ts');
const {
	HIGHLIGHT_PRESETS,
	highlightPresetId,
	highlightReactStyle,
	highlightStyleAttribute,
	resolveHighlightPresetVariables,
} = require('../src/core/highlightColors.ts');
const { getWorkspaceBubbleColorSchemeOverridden, isCustomWorkspaceColor } = require('../src/core/bubbleWorkspaceColors.ts');
const { hsvToRgb, rgbToHsv } = require('../src/components/ColorPicker/hsv.ts');

/** Every colour on a coarse grid of the cube, plus the greys between. */
function colourGrid() {
	const steps = [0, 34, 68, 102, 136, 170, 204, 238, 255];
	const colours = [];
	for (const r of steps) for (const g of steps) for (const b of steps) colours.push({ r, g, b });
	for (let v = 0; v <= 255; v += 5) colours.push({ r: v, g: v, b: v });
	return colours;
}

function themeTextColour(theme) {
	return theme.variables['--color-text'] || (isLightTheme(theme.id) ? '#111827' : '#e5e7eb');
}

describe('readableTextColor', () => {
	it('reaches 4.5:1 on every colour, including the mid-tones where near-black falls short', () => {
		let worst = Infinity;
		for (const colour of colourGrid()) {
			const ink = parseColor(readableTextColor(colour));
			worst = Math.min(worst, contrastRatio(colour, ink));
		}
		assert.ok(worst >= 4.5, `worst contrast ${worst.toFixed(2)}`);
	});

	it("keeps the theme's own ink whenever that already reads", () => {
		assert.equal(readableTextColor({ r: 255, g: 255, b: 255 }, { r: 17, g: 24, b: 39 }), '#111827');
		// Light ink on white doesn't read, so it isn't used.
		assert.notEqual(readableTextColor({ r: 255, g: 255, b: 255 }, { r: 229, g: 231, b: 235 }), '#e5e7eb');
	});
});

describe('highlight presets, per theme', () => {
	it('every preset on every theme has text at 4.5:1 or better', () => {
		const failures = [];
		for (const theme of THEMES) {
			const variables = resolveHighlightPresetVariables(theme.variables['--color-surface'], themeTextColour(theme));
			for (const preset of HIGHLIGHT_PRESETS) {
				const background = parseColor(variables[`--hl-${preset.id}`]);
				const ink = parseColor(variables[`--hl-${preset.id}-text`]);
				assert.ok(background && ink, `${theme.id} ${preset.id} resolved to colours`);
				const ratio = contrastRatio(background, ink);
				if (ratio < 4.5) failures.push(`${theme.id}/${preset.id} ${ratio.toFixed(2)}`);
			}
		}
		assert.deepEqual(failures, []);
	});

	it("look as they did on the theme's own surface: the old tint, made solid", () => {
		for (const theme of THEMES) {
			const surface = parseColor(theme.variables['--color-surface']);
			const variables = resolveHighlightPresetVariables(theme.variables['--color-surface'], themeTextColour(theme));
			for (const preset of HIGHLIGHT_PRESETS) {
				const old = {
					r: preset.seed.r * preset.alpha + surface.r * (1 - preset.alpha),
					g: preset.seed.g * preset.alpha + surface.g * (1 - preset.alpha),
					b: preset.seed.b * preset.alpha + surface.b * (1 - preset.alpha),
				};
				// Within one unit per channel: the two ways of writing the blend round a .5 differently.
				const now = parseColor(variables[`--hl-${preset.id}`]);
				for (const channel of ['r', 'g', 'b']) {
					assert.ok(Math.abs(now[channel] - old[channel]) <= 1, `${theme.id} ${preset.id} ${channel}: ${now[channel]} vs ${old[channel]}`);
				}
			}
		}
	});

	it('keep the theme ink where it reads (the light theme reads on all of them)', () => {
		const light = THEMES.find((theme) => theme.id === 'light');
		const variables = resolveHighlightPresetVariables(light.variables['--color-surface'], light.variables['--color-text']);
		for (const preset of HIGHLIGHT_PRESETS) assert.equal(variables[`--hl-${preset.id}-text`], '#111827', preset.id);
	});
});

describe('highlight mark styles', () => {
	it('a preset draws from its theme variables, background and ink both', () => {
		assert.equal(highlightPresetId('var(--hl-yellow)'), 'yellow');
		assert.equal(
			highlightStyleAttribute('var(--hl-yellow)'),
			'background-color: var(--hl-yellow); color: var(--hl-yellow-text); -webkit-text-fill-color: var(--hl-yellow-text)',
		);
		assert.deepEqual(highlightReactStyle('var(--hl-teal)'), {
			backgroundColor: 'var(--hl-teal)',
			color: 'var(--hl-teal-text)',
			WebkitTextFillColor: 'var(--hl-teal-text)',
		});
	});

	it('a custom colour is exactly that colour, with ink at 4.5:1 or better, for every colour', () => {
		for (const colour of colourGrid()) {
			const hex = toHex(colour);
			const style = highlightReactStyle(hex);
			assert.equal(style.backgroundColor, hex);
			const ratio = contrastRatio(colour, parseColor(style.color));
			assert.ok(ratio >= 4.5, `${hex}: ${ratio.toFixed(2)}`);
			assert.equal(style.WebkitTextFillColor, style.color);
		}
	});

	it('a colour pasted in as rgb() is measured the same way', () => {
		const style = highlightReactStyle('rgb(20, 40, 160)');
		assert.equal(style.backgroundColor, '#1428a0');
		assert.equal(style.color, '#ffffff');
	});

	it('no colour is the default highlight, which CSS draws', () => {
		assert.equal(highlightStyleAttribute(null), null);
		assert.equal(highlightStyleAttribute(''), null);
		assert.equal(highlightReactStyle(undefined), undefined);
	});

	it('never puts an arbitrary string from a doc into a style attribute', () => {
		assert.equal(highlightStyleAttribute('red; position: fixed; inset: 0'), null);
		assert.equal(highlightStyleAttribute('url(https://example.com/x.png)'), null);
		assert.equal(highlightStyleAttribute('var(--color-text)'), null);
		// A plain named colour from pasted HTML still works, inheriting the text colour as before.
		assert.equal(highlightStyleAttribute('yellow'), 'background-color: yellow; color: inherit; -webkit-text-fill-color: currentColor');
	});
});

describe('colour parsing', () => {
	it('reads hex in its short, long and alpha forms, and rgb()/rgba()', () => {
		assert.deepEqual(parseColor('#abc'), { r: 170, g: 187, b: 204 });
		assert.deepEqual(parseColor('#AABBCC'), { r: 170, g: 187, b: 204 });
		assert.deepEqual(parseColor('#aabbcc80'), { r: 170, g: 187, b: 204 });
		assert.deepEqual(parseColor('rgba(245, 190, 0, 0.42)'), { r: 245, g: 190, b: 0 });
		assert.deepEqual(parseColor('rgb(1 2 3 / 50%)'), { r: 1, g: 2, b: 3 });
		assert.equal(parseColor('var(--hl-yellow)'), null);
		assert.equal(parseColor('#12345'), null);
	});

	it('normalises what people type into the hex field', () => {
		assert.equal(normalizeHexColor('#ABC'), '#aabbcc');
		assert.equal(normalizeHexColor('4a90e2'), '#4a90e2');
		assert.equal(normalizeHexColor(' #4A90E2 '), '#4a90e2');
		assert.equal(normalizeHexColor('#4a90e'), null);
		assert.equal(normalizeHexColor('blue'), null);
	});
});

describe('the picker maths', () => {
	it('hex -> hsv -> hex comes back to the same colour', () => {
		for (const colour of colourGrid()) {
			assert.deepEqual(hsvToRgb(rgbToHsv(colour)), colour, toHex(colour));
		}
	});

	it('a grey keeps the hue you were on, so dragging through grey and back loses nothing', () => {
		assert.equal(rgbToHsv({ r: 128, g: 128, b: 128 }, 210).h, 210);
		assert.equal(rgbToHsv({ r: 0, g: 0, b: 0 }, 42).h, 42);
	});
});

describe('custom bubble colours', () => {
	it('accept only lowercase #rrggbb, the shape the picker writes and the server stores', () => {
		assert.equal(isCustomWorkspaceColor('#4a90e2'), true);
		assert.equal(isCustomWorkspaceColor('#4A90E2'), false);
		assert.equal(isCustomWorkspaceColor('#abc'), false);
		assert.equal(isCustomWorkspaceColor('blue'), false);
	});

	it('are the picked colour on every theme, with bubble text at 4.5:1 or better', () => {
		const samples = colourGrid().filter((_, index) => index % 7 === 0);
		for (const theme of THEMES) {
			for (const colour of samples) {
				const hex = toHex(colour);
				const scheme = getWorkspaceBubbleColorSchemeOverridden(theme.id, 'ws-1', { 'ws-1': hex });
				assert.equal(scheme.cardBackground, hex);
				const ratio = contrastRatio(colour, parseColor(scheme.textColor));
				assert.ok(ratio >= 4.5, `${theme.id} ${hex}: ${ratio.toFixed(2)}`);
			}
		}
	});

	it('leave the named tokens exactly as they were', () => {
		const before = getWorkspaceBubbleColorSchemeOverridden('light', 'ws-1', { 'ws-1': 'teal-dark' });
		assert.equal(before.token, 'teal-dark');
		assert.notEqual(before.cardBackground, '#2ea59a');
	});
});
