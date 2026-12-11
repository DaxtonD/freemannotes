import type { CircuitColorScheme, CircuitColors } from './markupTypes';

// Phase colours for circuit numbers, the way the wire is coloured on site. Breakers are numbered
// down both sides of a panel, so 1 and 2 are on phase A, 3 and 4 on B, 5 and 6 on C, then round
// again (single phase alternates between two legs). The number alone says which phase it's on.
//
// The colours go on the Count card's list and its Copy, and on any text or callout that holds a
// circuit line ("PP-101:2, 4, 6, N"): those save the scheme they were written with
// (`circuitColors`), so everyone sees the same colours and the PDF export draws them too.

/** Phase A, B, C. Single phase uses the first two. */
export const CIRCUIT_COLOR_SCHEMES: Record<CircuitColorScheme, readonly [string, string, string]> = {
	ca: ['#d32f2f', '#111111', '#1565c0'],
	us208: ['#111111', '#d32f2f', '#1565c0'],
	us480: ['#8b4513', '#f57c00', '#e0b000'],
	iec: ['#8b4513', '#111111', '#808080'],
};

export const CIRCUIT_COLOR_SCHEME_IDS = Object.keys(CIRCUIT_COLOR_SCHEMES) as CircuitColorScheme[];

const SCHEME_KEY = 'freemannotes.circuitColorScheme.v1';
const PHASES_KEY = 'freemannotes.circuitCountPhases.v1';

function readStored(key: string): string | null {
	try {
		return window.localStorage.getItem(key);
	} catch {
		return null;
	}
}

function store(key: string, value: string): void {
	try {
		window.localStorage.setItem(key, value);
	} catch {
		// Storage blocked: it still holds for now.
	}
}

/** This device's scheme, or 'off'. Canada unless changed: it's where the app's electrician works. */
export function readCircuitScheme(): CircuitColorScheme | 'off' {
	const stored = readStored(SCHEME_KEY);
	if (stored === 'off') return 'off';
	return stored && stored in CIRCUIT_COLOR_SCHEMES ? (stored as CircuitColorScheme) : 'ca';
}

export function saveCircuitScheme(scheme: CircuitColorScheme | 'off'): void {
	store(SCHEME_KEY, scheme);
}

export function readCircuitPhases(): 1 | 3 {
	return readStored(PHASES_KEY) === '1' ? 1 : 3;
}

export function saveCircuitPhases(phases: 1 | 3): void {
	store(PHASES_KEY, String(phases));
}

/** What a text written now should carry, or null with colours off. */
export function currentCircuitColors(): CircuitColors | null {
	const scheme = readCircuitScheme();
	return scheme === 'off' ? null : { scheme, phases: readCircuitPhases() };
}

/** The phase colour of one breaker. */
export function circuitNumberColor(number: number, colors: CircuitColors): string {
	const palette = CIRCUIT_COLOR_SCHEMES[colors.scheme];
	const row = Math.floor((number - 1) / 2);
	return palette[colors.phases === 1 ? row % 2 : row % 3];
}

function usable(colors: CircuitColors | null | undefined): colors is CircuitColors {
	// Read back from the shared doc, so it's checked rather than trusted.
	return Boolean(colors && colors.scheme in CIRCUIT_COLOR_SCHEMES && (colors.phases === 1 || colors.phases === 3));
}

// A circuit line: an optional panel, then breaker numbers, then an optional neutral. The panel is
// optional so the second line of one that wrapped still gets its colours.
const CIRCUIT_LINE = /^\s*(?:[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*:)?\d{1,3}(?:,\s*\d{1,3})*(?:,\s*N)?\s*$/;
const WITH_PANEL = /^\s*(?=[A-Za-z0-9-]*[A-Za-z])[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*:\d{1,3}(?:,\s*\d{1,3})*(?:,\s*N)?\s*$/m;

/** Does this text hold at least one full circuit line ("PP-101:2, 4, N")? */
export function hasCircuitLines(text: string): boolean {
	return WITH_PANEL.test(text);
}

// A table (a text markup with `table: true`, see the Count card): one row per line, the first the
// header. The viewer's CSS (.textTable in Markup.module.css) and the PDF export both lay rows out
// at this height, so the size worked out here is the size drawn.
/** Row height in ems: a 1.25 line plus 0.15em above and below. */
export const TABLE_ROW_EM = 1.55;
/** Space either side of a row's text, in ems. */
export const TABLE_PAD_EM = 0.35;
/** Outer border, in page units. */
export const TABLE_BORDER_UNITS = 1;

/** Room for the rows at this size. Bold digits run about 0.62em wide; a little spare is cheaper than a clipped row. */
export function countTableSize(rows: readonly string[], fontSize: number): { w: number; h: number } {
	const longest = Math.max(1, ...rows.map((row) => row.length));
	return {
		w: (longest * 0.64 + TABLE_PAD_EM * 2) * fontSize + TABLE_BORDER_UNITS * 2,
		h: rows.length * TABLE_ROW_EM * fontSize + TABLE_BORDER_UNITS * 2,
	};
}

export type TextSegment = { text: string; color: string | null };

/** One line cut into pieces, the breaker numbers in their phase colours; null keeps the text's own. */
export function circuitLineSegments(line: string, colors: CircuitColors | null | undefined): TextSegment[] {
	if (!usable(colors) || !CIRCUIT_LINE.test(line)) return [{ text: line, color: null }];
	const colon = line.indexOf(':');
	const segments: TextSegment[] = colon >= 0 ? [{ text: line.slice(0, colon + 1), color: null }] : [];
	for (const part of line.slice(colon + 1).split(/(\d{1,3})/)) {
		if (!part) continue;
		segments.push(/^\d+$/.test(part) ? { text: part, color: circuitNumberColor(Number(part), colors) } : { text: part, color: null });
	}
	return segments;
}
