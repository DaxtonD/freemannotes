import type { CSSProperties } from 'react';
import { mixRgb, normalizeHexColor, parseColor, readableTextColor, toHex, type Rgb } from './colorContrast';

// Text highlight colours, and the rule that keeps highlighted text readable.
//
// A highlight lives in the note's Yjs doc, so everybody who opens the note sees the same one, each
// on their own theme and their own (per-user) note colour. The highlight can't know either of those
// when somebody applies it. Until 2026-12 every preset was a see-through tint with the text colour
// left to inherit, so what you read was the note's own ink over the tint over whatever was under
// it. Measured across all 235 themes x 30 note colours, that dropped under 4.5:1 in 39% of cases
// and under 3:1 in 2,753 of them (yellow on a red note in Everforest dark medium: 2.28).
//
// So every highlight now carries its own text colour, measured against the highlight itself:
//
// - A preset (stored as `var(--hl-yellow)`, as it always was) resolves per THEME, in applyTheme:
//   the same tint as before composited onto the theme's surface, made solid, plus the theme's ink
//   if that reads on it, black or white if not. On an uncoloured note it looks exactly as it did.
// - A custom colour (stored as `#rrggbb`) is exactly the colour that was picked, everywhere, with
//   near-black or white text, whichever reads. A picked colour is a promise.
//
// Neither depends on the note underneath any more, which is the whole point: there is no note
// colour a highlight can land on that makes its own text unreadable.

export type HighlightPreset = { id: string; seed: Rgb; alpha: number };

// The seeds and strengths are the old rgba tints, unchanged, so presets look as they did.
export const HIGHLIGHT_PRESETS: readonly HighlightPreset[] = [
	{ id: 'yellow', seed: { r: 245, g: 190, b: 0 }, alpha: 0.42 },
	{ id: 'green', seed: { r: 40, g: 200, b: 80 }, alpha: 0.35 },
	{ id: 'blue', seed: { r: 50, g: 130, b: 240 }, alpha: 0.35 },
	{ id: 'pink', seed: { r: 230, g: 60, b: 150 }, alpha: 0.30 },
	{ id: 'purple', seed: { r: 150, g: 60, b: 230 }, alpha: 0.28 },
	{ id: 'orange', seed: { r: 240, g: 120, b: 20 }, alpha: 0.40 },
	{ id: 'teal', seed: { r: 20, g: 175, b: 165 }, alpha: 0.35 },
	{ id: 'red', seed: { r: 220, g: 50, b: 50 }, alpha: 0.32 },
	{ id: 'lime', seed: { r: 150, g: 210, b: 35 }, alpha: 0.34 },
	{ id: 'cyan', seed: { r: 35, g: 190, b: 220 }, alpha: 0.33 },
	{ id: 'rose', seed: { r: 235, g: 90, b: 115 }, alpha: 0.30 },
];

const PRESET_IDS = new Set(HIGHLIGHT_PRESETS.map((preset) => preset.id));
const PRESET_VAR_PATTERN = /^var\(--hl-([a-z]+)\)$/;
/** CSS named colours are letters only. Anything fancier goes nowhere near a style attribute. */
const NAMED_COLOR_PATTERN = /^[a-z]{3,24}$/i;

/** What a preset is stored as in the doc. Unchanged since presets existed. */
export function highlightPresetValue(id: string): string {
	return `var(--hl-${id})`;
}

/** The preset a stored colour refers to, or null if it is a custom colour (or nothing). */
export function highlightPresetId(color: string | null | undefined): string | null {
	const match = PRESET_VAR_PATTERN.exec(String(color ?? '').trim());
	return match && PRESET_IDS.has(match[1]) ? match[1] : null;
}

/**
 * The `--hl-<id>` and `--hl-<id>-text` custom properties for one theme, from its surface and text
 * colours. applyTheme sets these on the root element.
 */
export function resolveHighlightPresetVariables(surfaceColor: string, textColor: string): Record<string, string> {
	const surface = parseColor(surfaceColor) ?? { r: 255, g: 255, b: 255 };
	const text = parseColor(textColor);
	const variables: Record<string, string> = {};
	for (const preset of HIGHLIGHT_PRESETS) {
		const background = mixRgb(surface, preset.seed, preset.alpha);
		const rounded = parseColor(toHex(background))!;
		variables[`--hl-${preset.id}`] = toHex(rounded);
		variables[`--hl-${preset.id}-text`] = readableTextColor(rounded, text);
	}
	return variables;
}

type HighlightStyle = { background: string; text: string | null };

function resolveHighlightStyle(color: string | null | undefined): HighlightStyle | null {
	const value = String(color ?? '').trim();
	if (!value) return null;
	const presetId = highlightPresetId(value);
	if (presetId) return { background: `var(--hl-${presetId})`, text: `var(--hl-${presetId}-text)` };
	const rgb = parseColor(value);
	if (rgb) {
		const background = toHex(rgb);
		return { background, text: readableTextColor(rgb) };
	}
	// A named colour from pasted HTML ("yellow"). Can't be measured here, so it keeps the old
	// behaviour of inheriting the text colour.
	if (NAMED_COLOR_PATTERN.test(value)) return { background: value, text: null };
	// Anything else (another theme's variable, a stray declaration) is not put in a style
	// attribute; the mark falls back to the default highlight.
	return null;
}

/**
 * The inline style for a highlight mark in the editor's own HTML, or null for the default
 * highlight (which CSS styles via `mark:not([style])`).
 */
export function highlightStyleAttribute(color: string | null | undefined): string | null {
	const style = resolveHighlightStyle(color);
	if (!style) return null;
	const text = style.text ?? 'inherit';
	return `background-color: ${style.background}; color: ${text}; -webkit-text-fill-color: ${style.text ?? 'currentColor'}`;
}

/** The same, for the React-rendered previews (note cards, checklist rows). */
export function highlightReactStyle(color: string | null | undefined): CSSProperties | undefined {
	const style = resolveHighlightStyle(color);
	if (!style) return undefined;
	return style.text
		? { backgroundColor: style.background, color: style.text, WebkitTextFillColor: style.text }
		: { backgroundColor: style.background, color: 'inherit', WebkitTextFillColor: 'currentColor' };
}

// ── Recent custom colours ────────────────────────────────────────────────────
// Per device. A colour isn't personal, and a picker that forgets the shade you mixed a minute ago
// isn't one anybody uses twice.

const RECENT_STORAGE_KEY = 'freemannotes.highlightCustomColors.v1';
const RECENT_LIMIT = 6;

export function readRecentHighlightColors(): string[] {
	try {
		const raw = window.localStorage.getItem(RECENT_STORAGE_KEY);
		const parsed: unknown = raw ? JSON.parse(raw) : [];
		if (!Array.isArray(parsed)) return [];
		const colors: string[] = [];
		for (const entry of parsed) {
			const hex = typeof entry === 'string' ? normalizeHexColor(entry) : null;
			if (hex && !colors.includes(hex)) colors.push(hex);
		}
		return colors.slice(0, RECENT_LIMIT);
	} catch {
		return [];
	}
}

export function rememberRecentHighlightColor(color: string): string[] {
	const hex = normalizeHexColor(color);
	const current = readRecentHighlightColors();
	if (!hex) return current;
	const next = [hex, ...current.filter((entry) => entry !== hex)].slice(0, RECENT_LIMIT);
	try {
		window.localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
	} catch {
		// Private mode or full storage: the colour still applies, it just isn't remembered.
	}
	return next;
}
