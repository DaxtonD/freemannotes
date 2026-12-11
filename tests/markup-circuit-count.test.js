'use strict';

// Tests for NoteDocuments/markup/circuitCount.ts: the circuit quick count. Drag a box over a room
// on an electrical plan, get its circuit labels sorted and counted, and see which can share a
// neutral. Page text is built with buildOcrPageText (one run per line, boxes as page fractions),
// which is the same structure a pdf.js text layer produces.

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { buildOcrPageText } = require('../src/components/NoteDocuments/pdfTextSearch.ts');
const { countCircuitsInBox, groupNeutrals, formatNeutralGroup, insidePolygon, circuitTables, tallyCircuits } = require('../src/components/NoteDocuments/markup/circuitCount.ts');

const { circuitNumberColor, circuitLineSegments, hasCircuitLines, CIRCUIT_COLOR_SCHEMES } = require('../src/components/NoteDocuments/markup/circuitColors.ts');

const line = (t, left, top) => ({ t, b: [left, top, 0.08, 0.01] });

describe('circuit phase colours', () => {
	const [red, black, blue] = CIRCUIT_COLOR_SCHEMES.ca;
	const canada3 = { scheme: 'ca', phases: 3 };

	it('breakers 1-2 are A, 3-4 B, 5-6 C, then round again (Canada: red, black, blue)', () => {
		assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8].map((n) => circuitNumberColor(n, canada3)), [red, red, black, black, blue, blue, red, red]);
	});

	it('the USA swaps A and B; single phase alternates two legs', () => {
		assert.equal(circuitNumberColor(1, { scheme: 'us208', phases: 3 }), CIRCUIT_COLOR_SCHEMES.us208[0]);
		assert.deepEqual([2, 4, 6].map((n) => circuitNumberColor(n, { scheme: 'ca', phases: 1 })), [red, black, red]);
	});

	it('colours only the numbers of a circuit line, never the panel or the N', () => {
		const segments = circuitLineSegments('PP-101:2, 4, 6, N', canada3);
		assert.deepEqual(segments.map((s) => s.text).join(''), 'PP-101:2, 4, 6, N');
		assert.deepEqual(segments.filter((s) => s.color).map((s) => [s.text, s.color]), [['2', red], ['4', black], ['6', blue]]);
		assert.deepEqual(circuitLineSegments('Call the electrician at 3', canada3), [{ text: 'Call the electrician at 3', color: null }]);
		assert.deepEqual(circuitLineSegments('PP-101:2, 4, N', undefined), [{ text: 'PP-101:2, 4, N', color: null }]);
	});

	it('knows a text with a circuit line in it', () => {
		assert.equal(hasCircuitLines('Room 107\nPP-101:16, 18, 20, N'), true);
		assert.equal(hasCircuitLines('Meet at 10:30'), false);
	});
});
const WHOLE = { left: 0, top: 0, right: 1, bottom: 1 };

describe('countCircuitsInBox', () => {
	it('lists each circuit once, sorted, with how many labels name it', () => {
		const page = buildOcrPageText([
			line('PP-101:20', 0.5, 0.1), line('PP-101:4', 0.5, 0.2), line('PP-101:20', 0.5, 0.3),
			line('PP-101:2', 0.5, 0.4), line('PP-101:20', 0.5, 0.5), line('PP-101:41', 0.5, 0.6),
		]);
		const result = countCircuitsInBox(page, WHOLE);
		assert.deepEqual(result.circuits.map((c) => [c.key, c.count]), [['PP-101:2', 1], ['PP-101:4', 1], ['PP-101:20', 3], ['PP-101:41', 1]]);
		assert.equal(result.labels, 6);
		assert.equal(result.rects.length, 6);
	});

	it('only counts labels whose middle is inside the box', () => {
		const page = buildOcrPageText([line('PP-101:6', 0.1, 0.1), line('PP-101:18', 0.7, 0.7)]);
		const result = countCircuitsInBox(page, { left: 0.5, top: 0.5, right: 1, bottom: 1 });
		assert.deepEqual(result.circuits.map((c) => c.key), ['PP-101:18']);
	});

	it('keeps multi-pole circuits together and ignores scales and times', () => {
		const page = buildOcrPageText([line('2M:17,19', 0.1, 0.1), line('SCALE 1:50', 0.1, 0.2), line('10:30', 0.1, 0.3)]);
		const result = countCircuitsInBox(page, WHOLE);
		assert.deepEqual(result.circuits.map((c) => [c.panel, c.numbers]), [['2M', [17, 19]]]);
	});

	it('splits a label from text it only touches in the string', () => {
		// "+1000" sits above "PP-101:33". pdf.js can string them together with nothing between.
		const page = {
			text: '+1000pp-101:33',
			hasText: true,
			runOfChar: Int32Array.from([0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1]),
			offsetOfChar: Int32Array.from([0, 1, 2, 3, 4, 0, 1, 2, 3, 4, 5, 6, 7, 8]),
			runs: [
				{ originX: 100, originY: 100, alongX: 1, alongY: 0, upX: 0, upY: -1, advance: 30, fontHeight: 10, length: 5 },
				{ originX: 100, originY: 120, alongX: 1, alongY: 0, upX: 0, upY: -1, advance: 60, fontHeight: 10, length: 9 },
			],
			pageWidth: 1000,
			pageHeight: 1000,
		};
		assert.deepEqual(countCircuitsInBox(page, WHOLE).circuits.map((c) => c.key), ['PP-101:33']);
	});
});

describe('odd-shaped areas and tables per source', () => {
	it('an L-shaped room keeps its notch out', () => {
		const room = [{ x: 0, y: 0 }, { x: 0.6, y: 0 }, { x: 0.6, y: 0.3 }, { x: 0.3, y: 0.3 }, { x: 0.3, y: 0.6 }, { x: 0, y: 0.6 }];
		assert.equal(insidePolygon(0.1, 0.5, room), true);
		assert.equal(insidePolygon(0.5, 0.1, room), true);
		assert.equal(insidePolygon(0.5, 0.5, room), false);
	});

	it('splits the groups into a table per power source (his 2M and PP-111 example)', () => {
		const labels = ['2M:8', '2M:9', '2M:11', '2M:13', 'PP-111:1,3,5', 'PP-111:2'].map((key) => {
			const [panel, numbers] = key.split(':');
			return { key, panel, numbers: numbers.split(',').map(Number) };
		});
		const tables = circuitTables(groupNeutrals(tallyCircuits(labels), 3, new Set()));
		assert.deepEqual(tables, [
			{ panel: '2M', rows: ['8, N', '9, 11, 13, N'] },
			{ panel: 'PP-111', rows: ['1,3,5', '2, N'] },
		]);
	});
});

describe('groupNeutrals', () => {
	const circuits = ['PP-101:2', 'PP-101:4', 'PP-101:6', 'PP-101:16', 'PP-101:18', 'PP-101:20', 'PP-101:39', 'PP-101:41'].map((key) => ({
		key, panel: 'PP-101', numbers: [Number(key.split(':')[1])], count: 1,
	}));

	it('three-phase: up to three neighbouring breakers share a neutral (his example)', () => {
		const lines = groupNeutrals(circuits, 3, new Set()).map(formatNeutralGroup);
		assert.deepEqual(lines, ['PP-101:2, 4, 6, N', 'PP-101:16, 18, 20, N', 'PP-101:39, 41, N']);
	});

	it('a circuit that needs its own neutral stands alone (his second example)', () => {
		const lines = groupNeutrals(circuits, 3, new Set(['PP-101:6', 'PP-101:39', 'PP-101:41'])).map(formatNeutralGroup);
		assert.deepEqual(lines, ['PP-101:2, 4, N', 'PP-101:6, N', 'PP-101:16, 18, 20, N', 'PP-101:39, N', 'PP-101:41, N']);
	});

	it('single phase: pairs', () => {
		const lines = groupNeutrals(circuits.slice(0, 3), 1, new Set()).map(formatNeutralGroup);
		assert.deepEqual(lines, ['PP-101:2, 4, N', 'PP-101:6, N']);
	});

	it('a gap in the numbering starts a new group, and multi-pole circuits get no neutral', () => {
		const list = [
			{ key: 'PP-101:2', panel: 'PP-101', numbers: [2], count: 1 },
			{ key: 'PP-101:8', panel: 'PP-101', numbers: [8], count: 1 },
			{ key: 'PP-101:17,19', panel: 'PP-101', numbers: [17, 19], count: 1 },
		];
		assert.deepEqual(groupNeutrals(list, 3, new Set()).map(formatNeutralGroup), ['PP-101:2, N', 'PP-101:8, N', 'PP-101:17,19']);
	});

	it('a multi-pole circuit gets a neutral only when marked (his PP-111:32,34 catch)', () => {
		// The label can't say: straight 208 V needs none, a 120/208 V load or a split receptacle does.
		const list = [
			{ key: 'PP-111:32,34', panel: 'PP-111', numbers: [32, 34], count: 1 },
			{ key: 'PP-111:31,33,35', panel: 'PP-111', numbers: [31, 33, 35], count: 1 },
		];
		assert.deepEqual(groupNeutrals(list, 3, new Set()).map(formatNeutralGroup), ['PP-111:31,33,35', 'PP-111:32,34']);
		assert.deepEqual(
			groupNeutrals(list, 3, new Set(['PP-111:32,34', 'PP-111:31,33,35'])).map(formatNeutralGroup),
			['PP-111:31,33,35, N', 'PP-111:32,34, N'],
		);
		assert.deepEqual(circuitLineSegments('PP-111:32,34, N', { scheme: 'ca', phases: 3 }).filter((s) => s.color).map((s) => s.text), ['32', '34']);
	});
});
