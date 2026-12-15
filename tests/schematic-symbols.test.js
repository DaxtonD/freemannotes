'use strict';

// The Schematic symbols (drawings release 3, and PDF markup): every one well-formed, with its
// terminals on its own box; labels numbered by prefix through the drawing, a contact taking its
// coil's label; the label upright above a flat symbol and beside a standing one; a pilot lamp's
// lens taking the fill; and labels and lens colour reaching the exported PDF.

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const Y = require('yjs');
const { PDFDocument, PDFArray, PDFRawStream, decodePDFRawStream } = require('pdf-lib');
const { SYMBOLS, SYMBOL_CATEGORIES, symbolById, symbolHasBody } = require('../src/components/NoteDocuments/markup/markupSymbols.tsx');
const { SCHEMATIC_SYMBOLS } = require('../src/components/NoteDocuments/markup/schematicSymbols.ts');
const {
	cleanSymbolLabel,
	newSymbolLabel,
	symbolLabelPlacement,
	symbolTerminalPoints,
} = require('../src/components/NoteDocuments/markup/symbolLabels.ts');
const { isFillableMarkup, isLabelledSymbol, isMarkup, markupFill, MAX_SYMBOL_LABEL } = require('../src/components/NoteDocuments/markup/markupTypes.ts');
const { pickFillTarget } = require('../src/components/NoteDocuments/markup/markupGeometry.ts');
const { buildDrawingPdf } = require('../src/components/NoteDocuments/markup/exportDrawingPdf.ts');
const { DRAWING_FIRST_PAGE } = require('../src/components/NoteDocuments/markup/drawingPages.ts');

let next = 0;
const placed = (symbol, extra = {}) => {
	const definition = symbolById(symbol);
	next += 1;
	return {
		id: `s${next}`,
		kind: 'symbol',
		page: 1,
		color: '#111827',
		width: 0,
		symbol,
		rotation: 0,
		x: 100,
		y: 100,
		w: definition.w,
		h: definition.h,
		createdAt: next,
		updatedAt: next,
		...extra,
	};
};

describe('schematic symbols: the set', () => {
	it('has every symbol he asked for, in its own group', () => {
		assert.ok(SYMBOL_CATEGORIES.some((category) => category.id === 'schematic'));
		const ids = new Set(SCHEMATIC_SYMBOLS.map((definition) => definition.id));
		for (const id of ['schCoil', 'schContactNo', 'schContactNc', 'schPilotLamp', 'schTransformer', 'schContactor3', 'schMotor1', 'schMotor3',
			'schTimerCoil', 'schTimerNoOnDelay', 'schOverloadHeater', 'schHoa', 'schGround', 'schFuse', 'schPressureNo', 'schFloatNo', 'schLimitNo',
			'schTempNo', 'schBreaker1', 'schBreaker2', 'schBreaker3', 'schTerminalBlock', 'schMosfetN', 'schMosfetP', 'schDiode', 'schScr', 'schZener',
			'schOpAmp', 'schAnd', 'schNand', 'schOr', 'schNor', 'schXor', 'schNot', 'schPotentiometer', 'schBuzzer', 'schSpeaker', 'schAcSource',
			'schDcSource', 'schSpst', 'schSpdt', 'schDpst', 'schDpdt', 'schThermistorNtc', 'schThermistorPtc', 'schPhotocell', 'schLed',
			'schBridge', 'schResistor', 'schCapacitor', 'schInductor', 'schNpn', 'schPnp']) {
			assert.ok(ids.has(id), id);
		}
		for (const definition of SCHEMATIC_SYMBOLS) {
			assert.equal(definition.category, 'schematic', definition.id);
			assert.equal(symbolById(definition.id), definition, definition.id);
		}
		// Ids are stored in markup: one id, one symbol, across the whole library.
		assert.equal(new Set(SYMBOLS.map((definition) => definition.id)).size, SYMBOLS.length);
	});

	it('draws every one in a box 100 wide, with its terminals on that box', () => {
		for (const definition of SCHEMATIC_SYMBOLS) {
			assert.equal(definition.w, 100, definition.id);
			assert.ok(definition.parts.length > 0, definition.id);
			assert.ok(definition.terminals && definition.terminals.length > 0, `${definition.id} has terminals`);
			for (const [x, y] of definition.terminals) {
				assert.ok(x >= 0 && x <= definition.w && y >= 0 && y <= definition.h, `${definition.id} terminal ${x},${y} is on its box`);
				assert.ok(x === 0 || x === definition.w || y === 0 || y === definition.h, `${definition.id} terminal ${x},${y} is on an edge`);
			}
		}
	});

	it('keeps a two-terminal symbol on the rung line, so a row of them lines up', () => {
		for (const id of ['schCoil', 'schContactNo', 'schPbNc', 'schPilotLamp', 'schResistor', 'schFuse', 'schLimitNc', 'schTempNo']) {
			assert.deepEqual(symbolById(id).terminals, [[0, 30], [100, 30]], id);
		}
	});

	it('only uses characters the PDF fonts can draw inside a symbol', () => {
		for (const definition of SCHEMATIC_SYMBOLS) {
			for (const part of definition.parts) {
				if (part.type === 'text') assert.match(part.text, /^[\x20-\x7e\xa0-\xff]+$/, definition.id);
			}
		}
	});
});

describe('schematic symbols: labels', () => {
	it('numbers a new coil after the highest one in the drawing, on any page', () => {
		const coil = symbolById('schCoil');
		assert.equal(newSymbolLabel(coil, []), 'CR1');
		const items = [placed('schCoil', { label: 'CR1' }), placed('schCoil', { label: 'CR4', page: 2 }), placed('schPbNo', { label: 'PB9' })];
		assert.equal(newSymbolLabel(coil, items), 'CR5');
		assert.equal(newSymbolLabel(symbolById('schPbNc'), items), 'PB10');
		// A hand-written label that isn't prefix-and-number doesn't count.
		assert.equal(newSymbolLabel(coil, [placed('schCoil', { label: 'CR-A' }), placed('schCoil', { label: 'CRX9' })]), 'CR1');
	});

	it('gives a contact the label of the newest coil, and a timer contact the newest timer', () => {
		const items = [
			placed('schCoil', { label: 'CR1' }),
			placed('schContactorCoil', { label: 'M1' }),
			placed('schTimerCoil', { label: 'TR2' }),
			placed('schOverloadHeater', { label: 'OL1' }),
		];
		assert.equal(newSymbolLabel(symbolById('schContactNo'), items), 'M1');
		assert.equal(newSymbolLabel(symbolById('schContactNc'), items), 'M1');
		assert.equal(newSymbolLabel(symbolById('schTimerNoOnDelay'), items), 'TR2');
		assert.equal(newSymbolLabel(symbolById('schOverloadContact'), items), 'OL1');
		// No coil yet: no label to borrow.
		assert.equal(newSymbolLabel(symbolById('schContactNo'), []), undefined);
		// Symbols that don't get numbered.
		assert.equal(newSymbolLabel(symbolById('schGround'), items), undefined);
		assert.equal(newSymbolLabel(symbolById('receptacleDuplex'), items), undefined);
	});

	it('tidies a typed label and keeps it short', () => {
		assert.equal(cleanSymbolLabel('  CR12  '), 'CR12');
		assert.equal(cleanSymbolLabel('x'.repeat(40)).length, MAX_SYMBOL_LABEL);
		assert.equal(cleanSymbolLabel('   '), '');
	});

	it('accepts a label on a symbol, and refuses one that is not a short string', () => {
		assert.equal(isMarkup(placed('schCoil', { label: 'CR1' })), true);
		assert.equal(isMarkup(placed('schCoil')), true);
		assert.equal(isMarkup(placed('schCoil', { label: 12 })), false);
		assert.equal(isMarkup(placed('schCoil', { label: 'x'.repeat(MAX_SYMBOL_LABEL + 1) })), false);
		assert.equal(isLabelledSymbol(placed('schCoil')), true);
		assert.equal(isLabelledSymbol(placed('receptacleDuplex')), false);
	});

	it('puts the label above a flat symbol and beside a standing one, always upright', () => {
		const flat = symbolLabelPlacement(placed('schCoil', { label: 'CR1', x: 100, y: 100, w: 100, h: 60 }));
		assert.equal(flat.anchor, 'middle');
		assert.equal(flat.x, 150);
		assert.ok(flat.y < 100, 'above the top edge');
		const upsideDown = symbolLabelPlacement(placed('schCoil', { label: 'CR1', x: 100, y: 100, w: 100, h: 60, rotation: 180 }));
		assert.equal(upsideDown.anchor, 'middle');
		const standing = symbolLabelPlacement(placed('schCoil', { label: 'CR1', x: 100, y: 100, w: 100, h: 60, rotation: 90 }));
		assert.equal(standing.anchor, 'start');
		// Turned about its centre (150, 130), it stands 60 wide from x 120 to 180: the label starts past that.
		assert.ok(standing.x > 180, `${standing.x} is right of the symbol`);
		assert.ok(Math.abs(standing.y - 130) < 1e-9, 'level with its middle');
		assert.equal(symbolLabelPlacement(placed('schCoil', { x: 100, y: 100 })), null);
	});

	it('scales the label with the symbol', () => {
		const small = symbolLabelPlacement(placed('schCoil', { label: 'CR1', w: 50, h: 30 }));
		const big = symbolLabelPlacement(placed('schCoil', { label: 'CR1', w: 200, h: 120 }));
		assert.equal(big.size, small.size * 4);
	});
});

describe('schematic symbols: terminals and the lamp', () => {
	it('puts the terminals on the page with the symbol, scaled and turned', () => {
		const flat = symbolTerminalPoints(placed('schCoil', { x: 100, y: 100, w: 50, h: 30 }));
		assert.deepEqual(flat, [{ x: 100, y: 115 }, { x: 150, y: 115 }]);
		const turned = symbolTerminalPoints(placed('schCoil', { x: 100, y: 100, w: 100, h: 60, rotation: 90 }));
		// A quarter turn about (150, 130): the left end goes to the top, the right end to the bottom.
		assert.ok(Math.abs(turned[0].x - 150) < 1e-9 && Math.abs(turned[0].y - 80) < 1e-9, JSON.stringify(turned[0]));
		assert.ok(Math.abs(turned[1].x - 150) < 1e-9 && Math.abs(turned[1].y - 180) < 1e-9, JSON.stringify(turned[1]));
		assert.deepEqual(symbolTerminalPoints(placed('receptacleDuplex')), []);
	});

	it('lets a pilot lamp take a fill, and the bucket find it', () => {
		assert.equal(symbolHasBody(symbolById('schPilotLamp')), true);
		assert.equal(symbolHasBody(symbolById('schCoil')), false);
		const lamp = placed('schPilotLamp', { fill: '#d93025' });
		assert.equal(isFillableMarkup(lamp), true);
		assert.equal(markupFill(lamp), '#d93025');
		assert.equal(isFillableMarkup(placed('schCoil', { fill: '#d93025' })), false);
		assert.equal(markupFill(placed('schCoil', { fill: '#d93025' })), null);
		const plain = placed('schPilotLamp');
		assert.equal(pickFillTarget([plain], plain.x + 50, plain.y + 30), plain);
	});
});

/** The first page's drawing operators, as text. */
async function firstPageOperators(bytes) {
	const pdf = await PDFDocument.load(bytes);
	const contents = pdf.getPage(0).node.Contents();
	if (!contents) return '';
	const streams = contents instanceof PDFArray ? contents.asArray().map((ref) => pdf.context.lookup(ref)) : [contents];
	return streams
		.filter((stream) => stream instanceof PDFRawStream)
		.map((stream) => Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1'))
		.join('\n');
}

describe('schematic symbols: in the PDF', () => {
	it('exports the label and the lamp lens colour', async () => {
		const page = DRAWING_FIRST_PAGE.page;
		const doc = new Y.Doc();
		doc.getMap('markups').set('lamp', placed('schPilotLamp', { id: 'lamp', page, label: 'PL7', fill: '#d93025' }));
		const operators = await firstPageOperators(await buildDrawingPdf(doc, 'lamp.pdf'));
		// The lens fill (#d93025 is 0.85 0.19 0.15), and the label as text.
		assert.match(operators, /0\.85\d* 0\.18\d* 0\.14\d* rg|0\.85\d* 0\.19\d* 0\.15\d* rg/);
		assert.match(operators, /<50 4C 37>|\(PL7\)|<504C37>/i);
	});
});
