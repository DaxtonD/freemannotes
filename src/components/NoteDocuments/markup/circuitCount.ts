import { rectsForTextRange, type PdfHighlightRect, type PdfPageText } from '../pdfTextSearch';

// Circuit quick count: drag a box over part of an electrical plan and get every circuit label in
// it ("PP-101:20"), sorted and counted, plus which circuits can share a neutral. Planning conduit
// to a room used to mean reading every receptacle tag off the sheet by hand (his request,
// 2026-12-10, on a lab fit-out).
//
// It reads the PDF's own text, the same text Find searches (or the OCR of a scanned sheet). A
// print whose text was exported as lines (AutoCAD SHX fonts do this) has nothing to read; the card
// says so rather than claiming the room is empty.

/** One circuit as it appears in the box, and how many labels name it. */
export type CountedCircuit = {
	key: string;
	panel: string;
	/** More than one number is a multi-pole circuit ("2M:17,19"), kept together. */
	numbers: readonly number[];
	count: number;
};

export type NeutralGroup = { panel: string; numbers: readonly number[]; neutral: boolean; multiPole: boolean };

export type CircuitCount = {
	circuits: CountedCircuit[];
	/** Every label found, for outlining on the sheet. Page fractions. */
	rects: PdfHighlightRect[];
	labels: number;
};

/** A box on the page, as fractions of its width and height. */
export type PageBox = { left: number; top: number; right: number; bottom: number };

// Panel, colon, circuit number(s): "pp-101:20", "2m:17,19", "lp1:5". The text is folded to lower
// case. The panel needs a letter somewhere, so "1:50" (a scale) and "10:30" (a time) don't count.
const LABEL = /((?=[a-z0-9-]*[a-z])[a-z0-9]+(?:-[a-z0-9]+)*):(\d{1,3}(?:,\d{1,3})*)(?![0-9])/g;

/**
 * Page text with a space wherever two text runs only touch in the string. pdf.js strings runs
 * together with nothing between them unless it saw a line break, so "+1000" sitting above
 * "PP-101:33" can read "+1000pp-101:33", and the panel would come out as "1000PP-101". Runs that
 * really continue each other (a label drawn one letter at a time, which some PDF printers do)
 * start where the last one ended, and those stay joined.
 */
function separatedText(page: PdfPageText): { text: string; toPage: number[] } {
	let text = '';
	const toPage: number[] = [];
	for (let index = 0; index < page.text.length; index += 1) {
		const run = page.runOfChar[index];
		const previous = index > 0 ? page.runOfChar[index - 1] : run;
		if (run !== previous && page.text[index] !== ' ' && page.text[index - 1] !== ' ') {
			const a = page.runs[previous];
			const b = page.runs[run];
			const endX = a.originX + a.alongX * a.advance;
			const endY = a.originY + a.alongY * a.advance;
			const gap = Math.hypot(b.originX - endX, b.originY - endY);
			if (gap > 0.6 * Math.max(a.fontHeight, b.fontHeight)) {
				text += ' ';
				toPage.push(index);
			}
		}
		text += page.text[index];
		toPage.push(index);
	}
	return { text, toPage };
}

const naturalOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** One circuit label on the page: what it says, its box, and its middle. Page fractions. */
export type CircuitLabel = { key: string; panel: string; numbers: readonly number[]; rect: PdfHighlightRect; x: number; y: number };

/** Every circuit label on the page. */
export function findCircuitLabels(page: PdfPageText): CircuitLabel[] {
	const { text, toPage } = separatedText(page);
	const labels: CircuitLabel[] = [];
	for (const match of text.matchAll(LABEL)) {
		const start = toPage[match.index ?? 0];
		const end = toPage[(match.index ?? 0) + match[0].length - 1] + 1;
		const parts = rectsForTextRange(page, start, end);
		if (parts.length === 0) continue;
		const left = Math.min(...parts.map((rect) => rect.left));
		const top = Math.min(...parts.map((rect) => rect.top));
		const right = Math.max(...parts.map((rect) => rect.left + rect.width));
		const bottom = Math.max(...parts.map((rect) => rect.top + rect.height));
		const panel = match[1].toUpperCase();
		const numbers = match[2].split(',').map(Number);
		labels.push({
			key: `${panel}:${numbers.join(',')}`,
			panel,
			numbers,
			rect: { left, top, width: right - left, height: bottom - top },
			x: (left + right) / 2,
			y: (top + bottom) / 2,
		});
	}
	return labels;
}

/** The labels as circuits: one each, sorted by panel then breaker, with how many labels name it. */
export function tallyCircuits(labels: readonly CircuitLabel[]): CountedCircuit[] {
	const byKey = new Map<string, CountedCircuit>();
	for (const label of labels) {
		const existing = byKey.get(label.key);
		if (existing) existing.count += 1;
		else byKey.set(label.key, { key: label.key, panel: label.panel, numbers: label.numbers, count: 1 });
	}
	return Array.from(byKey.values()).sort((a, b) => (
		naturalOrder.compare(a.panel, b.panel) || a.numbers[0] - b.numbers[0] || a.numbers.length - b.numbers.length
	));
}

export type PagePoint = { x: number; y: number };

/** Inside a polygon (page fractions), by ray casting. A box is a four-point polygon. */
export function insidePolygon(x: number, y: number, polygon: readonly PagePoint[]): boolean {
	let inside = false;
	for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
		const a = polygon[index];
		const b = polygon[previous];
		if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
	}
	return inside;
}

export function boxPolygon(box: PageBox): PagePoint[] {
	return [{ x: box.left, y: box.top }, { x: box.right, y: box.top }, { x: box.right, y: box.bottom }, { x: box.left, y: box.bottom }];
}

/** Every circuit label whose middle is inside the box. */
export function countCircuitsInBox(page: PdfPageText, box: PageBox): CircuitCount {
	const inside = findCircuitLabels(page).filter((label) => label.x >= box.left && label.x <= box.right && label.y >= box.top && label.y <= box.bottom);
	return { circuits: tallyCircuits(inside), rects: inside.map((label) => label.rect), labels: inside.length };
}

/**
 * Which circuits can share a neutral. Down one side of a panel, consecutive breakers (2, 4, 6)
 * sit on different phases, so on a three-phase panel three of them can share one neutral, and on
 * single phase two can. A circuit marked in `dedicated` gets a neutral of its own.
 *
 * A multi-pole circuit ("PP-111:32,34") is listed whole, and has a neutral only when it's marked.
 * The label can't say: a straight 208/240 V load needs none, while a 120/208 V load or a split
 * 120 V receptacle on the same two breakers needs one (his catch, on a real print).
 */
export function groupNeutrals(circuits: readonly CountedCircuit[], phases: 1 | 3, dedicated: ReadonlySet<string>): NeutralGroup[] {
	const groups: NeutralGroup[] = [];
	const maxShared = phases === 3 ? 3 : 2;
	const panels = Array.from(new Set(circuits.map((circuit) => circuit.panel)));
	for (const panel of panels) {
		const onPanel = circuits.filter((circuit) => circuit.panel === panel);
		const panelGroups: NeutralGroup[] = [];
		for (const circuit of onPanel) {
			if (circuit.numbers.length > 1) panelGroups.push({ panel, numbers: circuit.numbers, neutral: dedicated.has(circuit.key), multiPole: true });
		}
		for (const side of [1, 0]) {
			let current: number[] = [];
			const flush = (): void => {
				if (current.length > 0) panelGroups.push({ panel, numbers: current, neutral: true, multiPole: false });
				current = [];
			};
			for (const circuit of onPanel) {
				if (circuit.numbers.length !== 1 || circuit.numbers[0] % 2 !== side) continue;
				const number = circuit.numbers[0];
				if (dedicated.has(circuit.key)) {
					flush();
					panelGroups.push({ panel, numbers: [number], neutral: true, multiPole: false });
					continue;
				}
				const last = current[current.length - 1];
				if (current.length > 0 && (number !== last + 2 || current.length >= maxShared)) flush();
				current.push(number);
			}
			flush();
		}
		panelGroups.sort((a, b) => a.numbers[0] - b.numbers[0]);
		groups.push(...panelGroups);
	}
	return groups;
}

/**
 * "PP-101:2, 4, 6, N" for breakers sharing a neutral. A multi-pole circuit keeps its label's
 * "32,34" so it reads as one circuit, not two: "PP-111:32,34", or "PP-111:32,34, N" with one.
 */
export function formatNeutralGroup(group: NeutralGroup): string {
	return `${group.panel}:${formatNeutralRow(group)}`;
}

/** A group without its panel, for a row under the panel's name in a table: "9, 11, 13, N". */
export function formatNeutralRow(group: NeutralGroup): string {
	if (group.multiPole) return `${group.numbers.join(',')}${group.neutral ? ', N' : ''}`;
	return `${group.numbers.join(', ')}, N`;
}

/** One table per panel (each power source on its own), its rows the neutral groups. */
export type CircuitTable = { panel: string; rows: string[] };

export function circuitTables(groups: readonly NeutralGroup[]): CircuitTable[] {
	const tables: CircuitTable[] = [];
	for (const group of groups) {
		const last = tables[tables.length - 1];
		if (last && last.panel === group.panel) last.rows.push(formatNeutralRow(group));
		else tables.push({ panel: group.panel, rows: [formatNeutralRow(group)] });
	}
	return tables;
}
