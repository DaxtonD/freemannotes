'use strict';

// Junction boxes and strut in the markup symbol library (markupSymbols.tsx, markupGeometry.ts).
// The point of these symbols is their size: on a scaled sheet a 6x6 box is drawn exactly 6 inches
// across, so you can see whether it fits. So the arithmetic from a sheet scale to page units is
// pinned down here on real scales, and so is the catalogue he asked for.

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { SYMBOLS, symbolById, symbolName, pageUnitsPerRealInch } = require('../src/components/NoteDocuments/markup/markupSymbols.tsx');
const {
	hitTestMarkup,
	markupBounds,
	resizeMarkup,
	snapStrutEnd,
	strutOutline,
	translateMarkup,
} = require('../src/components/NoteDocuments/markup/markupGeometry.ts');
const { isMarkup } = require('../src/components/NoteDocuments/markup/markupTypes.ts');
const { SCALE_PRESETS } = require('../src/components/NoteDocuments/markup/markupMeasure.ts');

const locale = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'locales', `${name}.json`), 'utf8'));
const EN = locale('en');
const ES = locale('es');
const lookup = (messages) => (key) => key.split('.').reduce((node, part) => (node ? node[part] : undefined), messages) ?? key;

const close = (actual, expected, what) => assert.ok(Math.abs(actual - expected) < 1e-9, `${what}: ${actual} != ${expected}`);

describe('true size on a scaled sheet', () => {
	it('quarter inch to the foot: a real inch is 1.5 points, so a 4" box is 6 points across', () => {
		// 1/4" on paper = 12" real, and a paper inch is 72 points.
		const scale = { system: 'imperial', realPerUnit: 48 / 72 };
		close(pageUnitsPerRealInch(scale), 1.5, 'units per inch');
		close(4 * pageUnitsPerRealInch(scale), 6, '4" box');
	});

	it('eighth inch to the foot halves it', () => {
		close(pageUnitsPerRealInch({ system: 'imperial', realPerUnit: 96 / 72 }), 0.75, 'units per inch');
	});

	it('a metric scale stores millimetres per point, and an inch is still 25.4 of them', () => {
		// 1:50 -> one point on paper is 50 * 25.4 / 72 real millimetres.
		const scale = { system: 'metric', realPerUnit: (50 * 25.4) / 72 };
		close(pageUnitsPerRealInch(scale), 72 / 50, 'units per inch');
	});

	it('agrees with the scale presets the scale panel actually offers', () => {
		const quarter = SCALE_PRESETS.find((preset) => preset.system === 'imperial' && Math.abs(preset.realPerUnit - 48 / 72) < 1e-9);
		assert.ok(quarter, 'a 1/4" = 1\'-0" preset exists');
		close(pageUnitsPerRealInch(quarter), 1.5, 'preset units per inch');
	});
});

describe('the box and strut catalogue', () => {
	const boxes = [
		['4x4x1_5', 4, 4, 1.5],
		['4x4x2_125', 4, 4, 2.125],
		['6x6x4', 6, 6, 4],
		['6x6x6', 6, 6, 6],
		['8x8x4', 8, 8, 4],
		['8x8x6', 8, 8, 6],
		['10x10x4', 10, 10, 4],
		['12x12x4', 12, 12, 4],
		['16x16x4', 16, 16, 4],
	];

	it('has every size he listed, the face from the front and the depth from above', () => {
		for (const [key, w, h, depth] of boxes) {
			const front = symbolById(`box${key}Front`);
			const top = symbolById(`box${key}Top`);
			assert.ok(front && top, `box ${key}`);
			assert.deepEqual(front.real, { w, h }, `${key} front`);
			assert.deepEqual(top.real, { w, h: depth }, `${key} top`);
			// Drawn at their own proportions, so the library picture is the right shape too.
			close(front.w / front.h, w / h, `${key} front proportions`);
			close(top.w / top.h, w / depth, `${key} top proportions`);
			assert.equal(front.category, 'boxes');
		}
	});

	it('has strut in both depths: the 1-5/8" face from the front, the depth from above', () => {
		assert.equal(symbolById('strut1Front').run.thickness, 1.625);
		assert.equal(symbolById('strut158Front').run.thickness, 1.625);
		assert.equal(symbolById('strut1Top').run.thickness, 1);
		assert.equal(symbolById('strut158Top').run.thickness, 1.625);
	});

	it('names them with the size filled in, in both languages', () => {
		assert.equal(symbolName(symbolById('box6x6x4Front'), lookup(EN)), '6×6×4 box, front');
		assert.equal(symbolName(symbolById('strut1Top'), lookup(EN)), 'Strut, 1" deep, top');
		assert.equal(symbolName(symbolById('box4x4x2_125Top'), lookup(ES)), 'Caja 4×4×2-1/8, planta');
	});

	it('every symbol in the library has a name in every locale, and no id is used twice', () => {
		const ids = new Set();
		for (const definition of SYMBOLS) {
			assert.ok(!ids.has(definition.id), `duplicate id ${definition.id}`);
			ids.add(definition.id);
			for (const [name, messages] of [['en', EN], ['es', ES]]) {
				const label = lookup(messages)(definition.nameKey);
				assert.notEqual(label, definition.nameKey, `${name} is missing ${definition.nameKey}`);
				if (definition.nameSize) assert.ok(label.includes('{size}'), `${name} ${definition.nameKey} has no {size}`);
			}
		}
	});
});

describe('strut runs', () => {
	const run = (patch = {}) => ({
		id: 's1', kind: 'strut', page: 1, color: '#e02424', width: 0.3, createdAt: 1, updatedAt: 1,
		x1: 0, y1: 0, x2: 100, y2: 0, thickness: 2, symbol: 'strut158Top', ...patch,
	});

	it('is a band centred on its line, square to it at any angle', () => {
		assert.deepEqual(strutOutline(run()), [0, 1, 100, 1, 100, -1, 0, -1]);
		const vertical = strutOutline(run({ x2: 0, y2: 50 }));
		assert.deepEqual(vertical, [-1, 0, -1, 50, 1, 50, 1, 0]);
	});

	it('snaps level or plumb when it is within a few degrees, and not when it clearly is not', () => {
		// 3 degrees off level.
		const nearlyLevel = snapStrutEnd(0, 0, 100, Math.tan((3 * Math.PI) / 180) * 100, false);
		assert.equal(nearlyLevel.y, 0);
		// Page coordinates are kept to a hundredth of a unit (roundUnit).
		assert.ok(Math.abs(nearlyLevel.x - Math.hypot(100, Math.tan((3 * Math.PI) / 180) * 100)) <= 0.005, 'keeps its length');
		const diagonal = snapStrutEnd(0, 0, 100, 30, false);
		assert.deepEqual(diagonal, { x: 100, y: 30 });
		// Shift goes to 45 like a line.
		const shifted = snapStrutEnd(0, 0, 100, 90, true);
		close(shifted.x, shifted.y, '45 degrees');
	});

	it('is picked anywhere on the band, which is often only a few units across', () => {
		assert.ok(hitTestMarkup(run(), 50, 0.9, 0));
		assert.ok(!hitTestMarkup(run(), 50, 2, 0));
	});

	it('takes up its thickness and its outline in the bounds', () => {
		const bounds = markupBounds(run());
		close(bounds.y, -1.15, 'top');
		close(bounds.h, 2.3, 'height');
	});

	it('keeps its thickness when it is stretched or moved', () => {
		const longer = resizeMarkup(run(), 'end', 160, 1, false);
		assert.equal(longer.thickness, 2);
		assert.equal(longer.x2, 160);
		assert.equal(longer.y2, 0, 'still level');
		const moved = translateMarkup(run(), 5, 7);
		assert.deepEqual([moved.x1, moved.y1, moved.x2, moved.y2, moved.thickness], [5, 7, 105, 7, 2]);
	});

	it('is checked like any other markup when it comes back from storage', () => {
		assert.ok(isMarkup(run()));
		assert.ok(!isMarkup(run({ thickness: 0 })));
		assert.ok(!isMarkup(run({ x2: 'far' })));
		assert.ok(!isMarkup(run({ symbol: undefined })));
	});
});
