// Colour arithmetic shared by anything that has to stay readable on a colour somebody picked:
// highlights in the editor and workspace bubbles. WCAG 2 relative luminance and contrast ratio,
// because that is what "readable" means in every accessibility checker people will hold this to.
//
// noteColors.ts and bubbleWorkspaceColors.ts grew their own copies of the hex half of this before
// it existed. They agree with it; they just predate it.

export type Rgb = { r: number; g: number; b: number };

/** WCAG AA for body text. Highlighted text is body text. */
export const READABLE_CONTRAST = 4.5;

const WHITE: Rgb = { r: 255, g: 255, b: 255 };
const BLACK: Rgb = { r: 0, g: 0, b: 0 };
/** The dark ink we prefer: pure black next to a bright colour is harsh, this isn't. */
const NEAR_BLACK: Rgb = { r: 17, g: 17, b: 17 };

/**
 * `#rgb`, `#rrggbb` (an `#rrggbbaa` alpha is dropped), `rgb(r, g, b)` or `rgba(r, g, b, a)`.
 * Anything else (named colours, `var(...)`) is null: those can't be measured from here.
 */
export function parseColor(value: string | null | undefined): Rgb | null {
	const raw = String(value ?? '').trim().toLowerCase();
	if (!raw) return null;
	const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(raw);
	if (hexMatch) {
		const digits = hexMatch[1];
		const full = digits.length === 3 ? digits.split('').map((d) => d + d).join('') : digits.slice(0, 6);
		return {
			r: parseInt(full.slice(0, 2), 16),
			g: parseInt(full.slice(2, 4), 16),
			b: parseInt(full.slice(4, 6), 16),
		};
	}
	// Both the comma form browsers serialise to and the space form people type.
	const rgbMatch = /^rgba?\(\s*(\d{1,3}(?:\.\d+)?)[\s,]+(\d{1,3}(?:\.\d+)?)[\s,]+(\d{1,3}(?:\.\d+)?)\s*(?:[,/]\s*[\d.]+%?\s*)?\)$/.exec(raw);
	if (rgbMatch) {
		const channel = (text: string): number => Math.max(0, Math.min(255, Math.round(Number(text))));
		return { r: channel(rgbMatch[1]), g: channel(rgbMatch[2]), b: channel(rgbMatch[3]) };
	}
	return null;
}

export function toHex({ r, g, b }: Rgb): string {
	const channel = (value: number): string => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0');
	return `#${channel(r)}${channel(g)}${channel(b)}`;
}

/** `#abc`, `abc`, `#AABBCC` -> `#aabbcc`; anything that isn't a whole hex colour -> null. */
export function normalizeHexColor(value: string | null | undefined): string | null {
	const raw = String(value ?? '').trim().replace(/^#/, '');
	if (!/^([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(raw)) return null;
	return toHex(parseColor(`#${raw}`)!);
}

/** `base` with `overlay` painted over it at `weight` opacity, which is how a browser composites. */
export function mixRgb(base: Rgb, overlay: Rgb, weight: number): Rgb {
	const w = Math.max(0, Math.min(1, weight));
	return {
		r: base.r + (overlay.r - base.r) * w,
		g: base.g + (overlay.g - base.g) * w,
		b: base.b + (overlay.b - base.b) * w,
	};
}

function channelLuminance(value: number): number {
	const normalized = value / 255;
	return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance({ r, g, b }: Rgb): number {
	return 0.2126 * channelLuminance(r) + 0.7152 * channelLuminance(g) + 0.0722 * channelLuminance(b);
}

export function contrastRatio(a: Rgb, b: Rgb): number {
	const l1 = relativeLuminance(a);
	const l2 = relativeLuminance(b);
	const [lighter, darker] = l1 >= l2 ? [l1, l2] : [l2, l1];
	return (lighter + 0.05) / (darker + 0.05);
}

/**
 * A text colour that reads on `background`, as a hex string. Always at least 4.5:1.
 *
 * `preferred` (a theme's own text colour, say) wins whenever it is readable, so text keeps the
 * theme's ink where it can. Otherwise near-black or white, whichever reads better, and pure black
 * for the one band of mid-tones where near-black falls a hair short. Every colour reaches at least
 * 4.58:1 against pure black or pure white (they tie at a relative luminance of 0.179), which is
 * why this can promise the floor for any background at all.
 */
export function readableTextColor(background: Rgb, preferred?: Rgb | null): string {
	if (preferred && contrastRatio(background, preferred) >= READABLE_CONTRAST) return toHex(preferred);
	const onWhite = contrastRatio(background, WHITE);
	const onNearBlack = contrastRatio(background, NEAR_BLACK);
	if (Math.max(onWhite, onNearBlack) >= READABLE_CONTRAST) return onNearBlack >= onWhite ? toHex(NEAR_BLACK) : toHex(WHITE);
	return contrastRatio(background, BLACK) >= onWhite ? toHex(BLACK) : toHex(WHITE);
}
