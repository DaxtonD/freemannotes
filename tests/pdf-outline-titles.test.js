'use strict';

// Page titles from the PDF's own outline (src/components/NoteDocuments/pdfOutline.ts): what the
// page list and the overlay picker call a page nobody has named in the markup.

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { outlineTitlesByPage, withOutlineTitles } = require('../src/components/NoteDocuments/pdfOutline.ts');

describe('outline titles by page', () => {
	it('gives each page the title of the entry that points at it', () => {
		const titles = outlineTitlesByPage([
			{ title: 'E-101 Lighting Plan', page: 1, depth: 0 },
			{ title: 'E-201 Power Plan', page: 2, depth: 0 },
		]);
		assert.deepEqual([...titles], [[1, 'E-101 Lighting Plan'], [2, 'E-201 Power Plan']]);
	});

	it('prefers the sheet over the discipline heading that points at the same page', () => {
		const titles = outlineTitlesByPage([
			{ title: 'Electrical', page: 3, depth: 0 },
			{ title: 'E-101 Lighting Plan', page: 3, depth: 1 },
			{ title: 'E-102 Lighting Plan L2', page: 4, depth: 1 },
		]);
		assert.equal(titles.get(3), 'E-101 Lighting Plan');
		assert.equal(titles.get(4), 'E-102 Lighting Plan L2');
	});

	it('keeps the first of two entries at the same depth', () => {
		const titles = outlineTitlesByPage([
			{ title: 'Panel schedules', page: 5, depth: 1 },
			{ title: 'Riser diagram', page: 5, depth: 1 },
		]);
		assert.equal(titles.get(5), 'Panel schedules');
	});

	it('leaves pages nothing points at without a title', () => {
		const titles = outlineTitlesByPage([{ title: 'Cover', page: 1, depth: 0 }, { title: 'Index', page: 4, depth: 0 }]);
		assert.equal(titles.has(2), false);
		assert.equal(titles.has(3), false);
		assert.equal(outlineTitlesByPage([]).size, 0);
	});
});

describe('names shown on pages', () => {
	it('lets a name given in the markup win over the PDF title', () => {
		const shown = withOutlineTitles(new Map([[1, 'North wing']]), new Map([[1, 'E-101 Lighting Plan'], [2, 'E-201 Power Plan']]));
		assert.equal(shown.get(1), 'North wing');
		assert.equal(shown.get(2), 'E-201 Power Plan');
	});

	it('hands back the same map when the PDF has no titles to add', () => {
		const names = new Map([[1, 'North wing']]);
		assert.equal(withOutlineTitles(names, new Map()), names);
	});
});
