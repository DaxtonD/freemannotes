import { normalizeHexColor } from '../../../core/colorContrast';

// Custom markup colours. The palettes are strong colours that survive printing, but trades have
// their own conventions (bright yellow for lighting, say), so each colour row also gets one custom
// slot. The colour itself is plain `#rrggbb` wherever it's stored: a markup, a layer, the pen.
// Which custom colour each row last used is this device's (like the highlighter's recent colours in
// core/highlightColors.ts), kept per row so a pale highlighter shade doesn't turn up as a pen colour.

export type CustomColorSlot = 'pen' | 'highlighter' | 'layer' | 'fill';

const STORAGE_KEY = 'freemannotes.markupCustomColors.v1';

/** A colour markup can be drawn in: any `#rrggbb`. */
export function isMarkupColor(value: unknown): value is string {
	return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}

function readAll(): Partial<Record<CustomColorSlot, string>> {
	try {
		const parsed: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || 'null');
		return parsed && typeof parsed === 'object' ? (parsed as Partial<Record<CustomColorSlot, string>>) : {};
	} catch {
		return {};
	}
}

export function readCustomMarkupColor(slot: CustomColorSlot): string | null {
	return normalizeHexColor(readAll()[slot]);
}

export function rememberCustomMarkupColor(slot: CustomColorSlot, color: string): string | null {
	const hex = normalizeHexColor(color);
	if (!hex) return readCustomMarkupColor(slot);
	try {
		window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...readAll(), [slot]: hex }));
	} catch {
		// Private mode or full storage: the colour still applies, it just isn't remembered.
	}
	return hex;
}
