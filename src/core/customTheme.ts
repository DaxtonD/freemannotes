// ─────────────────────────────────────────────────────────────────────────────
// "Your theme": colours someone picks themselves (Preferences > Appearance > Theme > Your theme).
//
// Kept on this device only, in localStorage. Clearing the browser's data removes it, and a device that
// hasn't got it (or lost it) falls back to a built-in theme instead of drawing a broken one, because
// the server stores each device's theme choice by name and may still say "custom" (theme.ts checks).
//
// A theme is 13 colours. Simple asks for four (background, cards, text, accent) and works the other
// nine out, the way the built-in themes are made; Advanced lets each of the nine be set too. Changing
// one of the four works the nine out again. Every stored colour is #rrggbb: anything else in storage
// is ignored, so nothing but a colour ever reaches a CSS variable.
// ─────────────────────────────────────────────────────────────────────────────

export const CUSTOM_THEME_ID = 'custom';
const STORAGE_KEY = 'freemannotes.customTheme.v1';

/** The four Simple asks for, in the order they're shown. */
export const CUSTOM_THEME_BASE_KEYS = ['--color-app-bg', '--color-surface', '--color-text', '--color-accent'] as const;
/** The nine worked out from them, which Advanced also shows. */
export const CUSTOM_THEME_DERIVED_KEYS = [
	'--color-surface-2',
	'--color-border',
	'--color-outline',
	'--color-text-muted',
	'--color-button-bg',
	'--color-button-text',
	'--color-input-bg',
	'--color-input-text',
	'--color-overlay',
] as const;
export const CUSTOM_THEME_KEYS = [...CUSTOM_THEME_BASE_KEYS, ...CUSTOM_THEME_DERIVED_KEYS] as const;

export type CustomThemeKey = (typeof CUSTOM_THEME_KEYS)[number];
export type CustomThemeColors = Record<CustomThemeKey, string>;
export type CustomThemeBase = Pick<CustomThemeColors, (typeof CUSTOM_THEME_BASE_KEYS)[number]>;

const HEX = /^#[0-9a-f]{6}$/i;

export function isHexColor(value: unknown): value is string {
	return typeof value === 'string' && HEX.test(value);
}

function channels(hex: string): [number, number, number] {
	const value = parseInt(hex.slice(1), 16);
	return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function toHex([r, g, b]: [number, number, number]): string {
	return `#${[r, g, b].map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, '0')).join('')}`;
}

/** `amount` of the way from `from` to `to`, in plain RGB. */
export function mixHex(from: string, to: string, amount: number): string {
	const a = channels(from);
	const b = channels(to);
	return toHex([a[0] + (b[0] - a[0]) * amount, a[1] + (b[1] - a[1]) * amount, a[2] + (b[2] - a[2]) * amount]);
}

/** WCAG relative luminance, 0 (black) to 1 (white). */
export function luminanceOf(hex: string): number {
	const [r, g, b] = channels(hex).map((c) => {
		const s = c / 255;
		return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two colours, 1 to 21. Body text wants 4.5 or more. */
export function contrastRatio(a: string, b: string): number {
	const [light, dark] = [luminanceOf(a), luminanceOf(b)].sort((x, y) => y - x);
	return (light + 0.05) / (dark + 0.05);
}

/**
 * The other nine from the four, as the built-in themes are built: raised panels a little toward the
 * text, borders and faint text mixed between background and text (solid, so a picker can show them),
 * buttons on the raised panel, text boxes on the background.
 */
export function deriveCustomTheme(base: CustomThemeBase): CustomThemeColors {
	const background = base['--color-app-bg'];
	const surface = base['--color-surface'];
	const text = base['--color-text'];
	const accent = base['--color-accent'];
	const surface2 = mixHex(surface, text, 0.08);
	return {
		'--color-app-bg': background,
		'--color-surface': surface,
		'--color-text': text,
		'--color-accent': accent,
		'--color-surface-2': surface2,
		'--color-border': mixHex(background, text, 0.2),
		'--color-outline': accent,
		'--color-text-muted': mixHex(background, text, 0.68),
		'--color-button-bg': surface2,
		'--color-button-text': text,
		'--color-input-bg': background,
		'--color-input-text': text,
		'--color-overlay': '#000000',
	};
}

/** A full, valid set, or null. One bad colour and the whole thing is refused rather than half-applied. */
export function parseCustomTheme(raw: unknown): CustomThemeColors | null {
	if (!raw || typeof raw !== 'object') return null;
	const colors = {} as CustomThemeColors;
	for (const key of CUSTOM_THEME_KEYS) {
		const value = (raw as Record<string, unknown>)[key];
		if (!isHexColor(value)) return null;
		colors[key] = value.toLowerCase();
	}
	return colors;
}

export function readCustomTheme(): CustomThemeColors | null {
	try {
		if (typeof localStorage === 'undefined') return null;
		const raw = localStorage.getItem(STORAGE_KEY);
		return raw ? parseCustomTheme(JSON.parse(raw)) : null;
	} catch {
		return null;
	}
}

/** False when the browser won't store it (private mode, storage full): the caller says it wasn't saved. */
export function writeCustomTheme(colors: CustomThemeColors): boolean {
	const valid = parseCustomTheme(colors);
	if (!valid) return false;
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(valid));
		return true;
	} catch {
		return false;
	}
}

/** The CSS variables to apply. Only the dimmed backdrop behind windows needs to see through. */
export function customThemeVariables(colors: CustomThemeColors): Record<string, string> {
	const variables: Record<string, string> = { ...colors };
	const [r, g, b] = channels(colors['--color-overlay']);
	variables['--color-overlay'] = `rgba(${r}, ${g}, ${b}, 0.55)`;
	return variables;
}

/** Light enough to want dark status-bar icons and the light banners: by its own background. */
export function isCustomThemeLight(colors: CustomThemeColors): boolean {
	return luminanceOf(colors['--color-app-bg']) > 0.4;
}

/** Text that's hard to read on the background or on the cards (under WCAG's 4.5:1 for body text). */
export function isCustomThemeHardToRead(colors: CustomThemeColors): boolean {
	const text = colors['--color-text'];
	return contrastRatio(text, colors['--color-app-bg']) < 4.5 || contrastRatio(text, colors['--color-surface']) < 4.5;
}

/**
 * A starting point from another theme's variables: its own colours wherever they're plain #rrggbb
 * (some built-in themes use rgba for borders and faint text), worked out from its four where not.
 * Null when even the four aren't plain colours.
 */
export function customThemeFromVariables(variables: Record<string, string>): CustomThemeColors | null {
	const base = {} as CustomThemeBase;
	for (const key of CUSTOM_THEME_BASE_KEYS) {
		const value = variables[key];
		if (!isHexColor(value)) return null;
		base[key] = value.toLowerCase();
	}
	const colors = deriveCustomTheme(base);
	for (const key of CUSTOM_THEME_DERIVED_KEYS) {
		const value = variables[key];
		if (isHexColor(value)) colors[key] = value.toLowerCase();
	}
	return colors;
}

export function sameCustomTheme(a: CustomThemeColors | null, b: CustomThemeColors | null): boolean {
	if (!a || !b) return a === b;
	return CUSTOM_THEME_KEYS.every((key) => a[key].toLowerCase() === b[key].toLowerCase());
}

/** Starting points for "Start from light" and "Start from dark". */
export const CUSTOM_THEME_LIGHT_START: CustomThemeColors = deriveCustomTheme({
	'--color-app-bg': '#f5f7fb',
	'--color-surface': '#ffffff',
	'--color-text': '#1f2937',
	'--color-accent': '#2563eb',
});
export const CUSTOM_THEME_DARK_START: CustomThemeColors = deriveCustomTheme({
	'--color-app-bg': '#0b0f14',
	'--color-surface': '#151b23',
	'--color-text': '#e5e7eb',
	'--color-accent': '#60a5fa',
});
