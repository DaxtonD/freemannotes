import type { Rgb } from '../../core/colorContrast';

// Hue / saturation / value, the model behind the picker's square (saturation across, value up)
// and its hue strip. Kept apart from the component so the round trip can be tested.

export type Hsv = { h: number; s: number; v: number };

/** h in [0, 360), s and v in [0, 1]. */
export function hsvToRgb({ h, s, v }: Hsv): Rgb {
	const hue = ((h % 360) + 360) % 360;
	const chroma = v * s;
	const x = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
	const m = v - chroma;
	let r = 0;
	let g = 0;
	let b = 0;
	if (hue < 60) [r, g, b] = [chroma, x, 0];
	else if (hue < 120) [r, g, b] = [x, chroma, 0];
	else if (hue < 180) [r, g, b] = [0, chroma, x];
	else if (hue < 240) [r, g, b] = [0, x, chroma];
	else if (hue < 300) [r, g, b] = [x, 0, chroma];
	else [r, g, b] = [chroma, 0, x];
	return { r: Math.round((r + m) * 255), g: Math.round((g + m) * 255), b: Math.round((b + m) * 255) };
}

/**
 * The inverse. A grey has no hue of its own, so `fallbackHue` is kept for it: dragging the square
 * to its grey edge and back shouldn't throw away the hue you were on.
 */
export function rgbToHsv({ r, g, b }: Rgb, fallbackHue = 0): Hsv {
	const rn = r / 255;
	const gn = g / 255;
	const bn = b / 255;
	const max = Math.max(rn, gn, bn);
	const min = Math.min(rn, gn, bn);
	const delta = max - min;
	let h = fallbackHue;
	if (delta > 0) {
		if (max === rn) h = 60 * (((gn - bn) / delta) % 6);
		else if (max === gn) h = 60 * ((bn - rn) / delta + 2);
		else h = 60 * ((rn - gn) / delta + 4);
		if (h < 0) h += 360;
	}
	return { h, s: max === 0 ? 0 : delta / max, v: max };
}
