const test = require('node:test');
const assert = require('node:assert/strict');
const XLSX = require('xlsx');
const { extractDocumentText } = require('../server/noteDocumentPreview');

// Spreadsheets get parsed on the server, straight out of files people upload, which
// makes SheetJS the most exposed parser we run. These tests exist so a swap or an
// upgrade has to prove it still reads every format we accept, because "it installed
// fine" says nothing about whether .ods still comes out as text.

function buildWorkbook(bookType) {
	const workbook = XLSX.utils.book_new();
	XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
		['item', 'qty'],
		['bolts', 12],
		['washers', 40],
	]), 'Parts');
	XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['note'], ['order more']]), 'Notes');
	return XLSX.write(workbook, { type: 'buffer', bookType });
}

for (const extension of ['xlsx', 'xls', 'ods']) {
	test(`extracts every sheet of an ${extension} as text, in sheet order`, async () => {
		const result = await extractDocumentText({ buffer: buildWorkbook(extension), extension });
		assert.equal(result.errorMessage, undefined);
		assert.equal(result.pageCount, 2);
		assert.equal(result.text, 'Parts\nitem,qty\nbolts,12\nwashers,40\n\nNotes\nnote\norder more');
	});
}

test('a date cell comes out as the date a person would read, not a serial number', async () => {
	// Built the way Excel actually stores a date: a day count since 1899-12-30 plus a
	// date format. Handing SheetJS a JS Date to write instead can land a day early,
	// depending on the machine's timezone (its writer converts through local time),
	// which is a bug in a code path we never run. Uploads are written by Excel; we
	// only read.
	const workbook = XLSX.utils.book_new();
	const sheet = XLSX.utils.aoa_to_sheet([['due']]);
	sheet.A2 = { t: 'n', v: 46355, z: 'm/d/yy' };
	sheet['!ref'] = 'A1:A2';
	XLSX.utils.book_append_sheet(workbook, sheet, 'Dates');
	const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
	const result = await extractDocumentText({ buffer, extension: 'xlsx' });
	assert.equal(result.errorMessage, undefined);
	assert.equal(result.text, 'Dates\ndue\n11/29/26');
});

test('the installed SheetJS is the patched vendor build, not the npm registry copy', () => {
	// npm's newest xlsx is 0.18.5 forever, because SheetJS stopped publishing there,
	// and 0.18.5 has two HIGH advisories: prototype pollution (fixed in 0.19.3) and a
	// ReDoS (fixed in 0.20.2). package.json points at the vendor's own tarball instead.
	// One innocent `npm install xlsx` swaps the registry copy back in, the app keeps
	// working perfectly, and this is the only thing that would ever notice.
	const [major, minor, patch] = XLSX.version.split('.').map(Number);
	const comparable = major * 1e6 + minor * 1e3 + patch;
	assert.ok(
		comparable >= 20002,
		`xlsx ${XLSX.version} is the vulnerable npm registry build. Reinstall from https://cdn.sheetjs.com (see CONTRIBUTING.md).`,
	);
});
