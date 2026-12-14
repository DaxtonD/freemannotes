import { markupsBounds } from './markupGeometry';
import type { Markup } from './markupTypes';

// Paper sizes a drawing page can be (Advanced mode, chosen per page in the Pages panel). Page units
// are PDF points, 72 to the inch, the same scale as a PDF page, so a page drawn on Tabloid exports
// as a real 11 × 17 sheet.
//
// The sizes are stored portrait (width < height); a page's orientation is just which side is longer.
// A page that matches none of them (an app version with more sizes, or a PDF's blank page) still
// shows its real size; the picker calls it Custom and leaves it alone until you pick one.

export type PageOrientation = 'portrait' | 'landscape';

export type PageSizeId = 'letter' | 'legal' | 'tabloid' | 'a4' | 'a3' | 'archC' | 'archD' | 'archE';

export type PageSizeDef = {
	id: PageSizeId;
	/** i18n key for a name that gets translated (Letter is Carta in Spanish); absent for names that don't (A4, ARCH D). */
	nameKey?: string;
	name: string;
	/** Its printed size, the way it's written on a box of paper. Not translated. */
	dimensions: string;
	/** Portrait, in points. */
	width: number;
	height: number;
};

const MM_TO_POINTS = 72 / 25.4;
const mm = (value: number): number => Math.round(value * MM_TO_POINTS * 100) / 100;

export const PAGE_SIZES: readonly PageSizeDef[] = [
	{ id: 'letter', nameKey: 'documents.pageSizeLetter', name: 'Letter', dimensions: '8.5 × 11 in', width: 612, height: 792 },
	{ id: 'legal', nameKey: 'documents.pageSizeLegal', name: 'Legal', dimensions: '8.5 × 14 in', width: 612, height: 1008 },
	{ id: 'tabloid', nameKey: 'documents.pageSizeTabloid', name: 'Tabloid', dimensions: '11 × 17 in', width: 792, height: 1224 },
	{ id: 'a4', name: 'A4', dimensions: '210 × 297 mm', width: mm(210), height: mm(297) },
	{ id: 'a3', name: 'A3', dimensions: '297 × 420 mm', width: mm(297), height: mm(420) },
	{ id: 'archC', name: 'ARCH C', dimensions: '18 × 24 in', width: 1296, height: 1728 },
	{ id: 'archD', name: 'ARCH D', dimensions: '24 × 36 in', width: 1728, height: 2592 },
	{ id: 'archE', name: 'ARCH E', dimensions: '36 × 48 in', width: 2592, height: 3456 },
];

/** Half a point either way still counts as the size: A4 written by another tool may round differently. */
const SIZE_TOLERANCE = 0.5;

export function pageOrientation(width: number, height: number): PageOrientation {
	return width > height ? 'landscape' : 'portrait';
}

/** Which listed size a page is, whichever way round it's turned; null for a size not on the list. */
export function matchPageSize(width: number, height: number): PageSizeDef | null {
	const short = Math.min(width, height);
	const long = Math.max(width, height);
	return PAGE_SIZES.find((size) => Math.abs(size.width - short) <= SIZE_TOLERANCE && Math.abs(size.height - long) <= SIZE_TOLERANCE) ?? null;
}

/** A listed size turned the given way, in points. */
export function pageSizeDimensions(id: PageSizeId, orientation: PageOrientation): { width: number; height: number } | null {
	const size = PAGE_SIZES.find((entry) => entry.id === id);
	if (!size) return null;
	return orientation === 'landscape' ? { width: size.height, height: size.width } : { width: size.width, height: size.height };
}

/**
 * Would anything drawn on this page end up off it at the new size? The drawing stays put from the
 * top-left corner when a page changes size, so only the right and bottom edges can cut anything
 * off. A stroke's own thickness counts, but a line drawn right along the old edge shouldn't
 * raise the alarm over a fraction of a point, hence the small tolerance.
 */
export function drawingFallsOffPage(markups: readonly Markup[], width: number, height: number): boolean {
	const bounds = markupsBounds(markups);
	if (!bounds) return false;
	return bounds.x + bounds.w > width + SIZE_TOLERANCE || bounds.y + bounds.h > height + SIZE_TOLERANCE;
}
