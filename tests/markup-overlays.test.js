'use strict';

// Sheet overlays (markup/markupOverlays.ts): the placement maths has to put points exactly where it
// says, because "line the mechanical sheet up on the electrical one" is the whole feature.

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
	IDENTITY,
	alignByTwoPoints,
	applyMatrix,
	fitMatrix,
	invert,
	isSheetOverlay,
	multiply,
	nudge,
	overlayOpacity,
	parseOverlayView,
	rotate,
	serializeOverlayView,
	stretch,
	DEFAULT_OVERLAY_OPACITY,
} = require('../src/components/NoteDocuments/markup/markupOverlays.ts');

const near = (actual, expected, what) => {
	assert.ok(Math.abs(actual.x - expected.x) < 1e-6 && Math.abs(actual.y - expected.y) < 1e-6, `${what}: (${actual.x}, ${actual.y}) != (${expected.x}, ${expected.y})`);
};

describe('two-point alignment', () => {
	it('puts both picked overlay points exactly on the picked sheet points', () => {
		const fromA = { x: 100, y: 120 };
		const fromB = { x: 400, y: 160 };
		const toA = { x: 210, y: 90 };
		const toB = { x: 760, y: 300 };
		const matrix = alignByTwoPoints(fromA, fromB, toA, toB);
		near(applyMatrix(matrix, fromA), toA, 'A');
		near(applyMatrix(matrix, fromB), toB, 'B');
	});

	it('only scales, turns and shifts: a square stays square', () => {
		const matrix = alignByTwoPoints({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 5, y: 5 }, { x: 5, y: 25 });
		const corner = applyMatrix(matrix, { x: 10, y: 10 });
		// Twice the size, a quarter turn clockwise (y down), moved to (5, 5).
		near(corner, { x: -15, y: 25 }, 'square corner');
	});

	it('refuses two picks on the same spot', () => {
		assert.equal(alignByTwoPoints({ x: 1, y: 1 }, { x: 1, y: 1 }, { x: 0, y: 0 }, { x: 5, y: 5 }), null);
		assert.equal(alignByTwoPoints({ x: 1, y: 1 }, { x: 9, y: 1 }, { x: 3, y: 3 }, { x: 3, y: 3 }), null);
	});
});

describe('manual adjustment', () => {
	const start = alignByTwoPoints({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 50 }, { x: 150, y: 60 });

	it('nudges in sheet units', () => {
		near(applyMatrix(nudge(start, 3, -2), { x: 0, y: 0 }), { x: 53, y: 48 }, 'nudged');
	});

	it('stretches about a point, which stays where it is', () => {
		const pivot = { x: 50, y: 50 };
		const stretched = stretch(start, 1.1, 1, pivot);
		near(applyMatrix(stretched, { x: 0, y: 0 }), pivot, 'pivot');
		const far = applyMatrix(stretched, { x: 100, y: 0 });
		const before = applyMatrix(start, { x: 100, y: 0 });
		assert.ok(Math.abs(far.x - (50 + (before.x - 50) * 1.1)) < 1e-6, 'across only');
		assert.ok(Math.abs(far.y - before.y) < 1e-6, 'not down');
	});

	it('turns about a point, which stays where it is', () => {
		const pivot = { x: 50, y: 50 };
		const turned = rotate(start, 90, pivot);
		near(applyMatrix(turned, { x: 0, y: 0 }), pivot, 'pivot');
		// A point 10 to the right of the pivot ends up 10 below it (clockwise, y down).
		near(applyMatrix(rotate(IDENTITY, 90, pivot), { x: 60, y: 50 }), { x: 50, y: 60 }, 'quarter turn');
	});

	it('inverts, so a tap on the sheet can be read on the overlay', () => {
		const matrix = stretch(rotate(start, 7, { x: 10, y: 20 }), 1.02, 0.97, { x: 300, y: 200 });
		near(applyMatrix(multiply(invert(matrix), matrix), { x: 123, y: 456 }), { x: 123, y: 456 }, 'round trip');
	});

	it('starts fitted and centred on the sheet', () => {
		const matrix = fitMatrix({ width: 612, height: 792 }, { width: 1224, height: 792 });
		near(applyMatrix(matrix, { x: 0, y: 0 }), { x: 306, y: 0 }, 'top left');
		near(applyMatrix(matrix, { x: 612, y: 792 }), { x: 918, y: 792 }, 'bottom right');
	});
});

describe('stored overlays and the personal view', () => {
	const overlay = { id: 'o1', page: 3, sourcePage: 7, matrix: [1, 0, 0, 1, 0, 0], tint: '#1c64f2', createdAt: 1 };

	it('checks what comes back from storage', () => {
		assert.ok(isSheetOverlay(overlay));
		assert.ok(isSheetOverlay({ ...overlay, tint: null }));
		assert.ok(!isSheetOverlay({ ...overlay, matrix: [0, 0, 0, 0, 0, 0] }), 'flattened');
		assert.ok(!isSheetOverlay({ ...overlay, matrix: [1, 0, 0] }));
		assert.ok(!isSheetOverlay({ ...overlay, tint: 'blue' }));
		assert.ok(!isSheetOverlay({ ...overlay, sourcePage: 0 }));
	});

	it('keeps fade and hide per device, and reads junk as the default', () => {
		const view = parseOverlayView(serializeOverlayView({ hidden: new Set(['o2']), opacity: new Map([['o1', 0.3]]) }));
		assert.ok(view.hidden.has('o2'));
		assert.equal(overlayOpacity(view, 'o1'), 0.3);
		assert.equal(overlayOpacity(view, 'other'), DEFAULT_OVERLAY_OPACITY);
		assert.equal(overlayOpacity(parseOverlayView('{nope'), 'o1'), DEFAULT_OVERLAY_OPACITY);
		assert.equal(overlayOpacity(parseOverlayView(JSON.stringify({ opacity: { o1: -4 } })), 'o1'), 0.1, 'never invisible');
	});
});
