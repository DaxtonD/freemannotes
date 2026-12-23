'use strict';

// "Find in note" (src/core/noteFind.ts, src/core/noteFindMarks.ts): what a global search found,
// marked when a note is opened from the results.
//
// The rule that matters most: the note marks exactly what the result snippet marked (the same
// case-insensitive, non-overlapping match as SearchHighlight), at the right document positions, and
// a collapsed section is only opened when something inside it matched.
//
// Run individually:  node --test tests/note-find.test.js

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { bundleClient } = require('../scripts/testing/bundleClient.cjs');

const app = bundleClient(`
	export { collapsedHeadingsHidingMatches, findTextMatches, locateFindMatch, stepFindIndex, totalFindMatches } from './src/core/noteFind';
	export { collectDocFindMatches } from './src/core/noteFindMarks';
	export { getSchemaForVariant } from './src/core/richText';
`);

describe('matching text', () => {
	it('finds every occurrence, case ignored, left to right', () => {
		assert.deepEqual(app.findTextMatches('Filter first. The FILTER slot; a filter.', 'filter'), [
			{ start: 0, end: 6 },
			{ start: 18, end: 24 },
			{ start: 33, end: 39 },
		]);
	});

	it('never overlaps, trims the query, and finds nothing for nothing', () => {
		assert.deepEqual(app.findTextMatches('aaaa', 'aa'), [{ start: 0, end: 2 }, { start: 2, end: 4 }]);
		assert.deepEqual(app.findTextMatches('a filter', '  filter '), [{ start: 2, end: 8 }]);
		assert.deepEqual(app.findTextMatches('a filter', '   '), []);
		assert.deepEqual(app.findTextMatches('', 'x'), []);
	});

	it('keeps positions right after a letter that lower-cases to two', () => {
		// "İ".toLowerCase() is two characters; a plain toLowerCase would shift every later position.
		const text = 'İstanbul filter';
		const [match] = app.findTextMatches(text, 'filter');
		assert.equal(text.slice(match.start, match.end), 'filter');
	});
});

describe('numbering the matches across the note', () => {
	const segments = [
		{ key: 'title', count: 1 },
		{ key: 'item:a', count: 0 },
		{ key: 'item:b', count: 2 },
		{ key: 'item:c', count: 1 },
	];

	it('counts them all and says which part each one is in', () => {
		assert.equal(app.totalFindMatches(segments), 4);
		assert.deepEqual(app.locateFindMatch(segments, 0), { key: 'title', local: 0 });
		assert.deepEqual(app.locateFindMatch(segments, 1), { key: 'item:b', local: 0 });
		assert.deepEqual(app.locateFindMatch(segments, 2), { key: 'item:b', local: 1 });
		assert.deepEqual(app.locateFindMatch(segments, 3), { key: 'item:c', local: 0 });
		assert.equal(app.locateFindMatch(segments, 4), null);
	});

	it('up and down wrap round at the ends', () => {
		assert.equal(app.stepFindIndex(3, 4, 1), 0);
		assert.equal(app.stepFindIndex(0, 4, -1), 3);
		assert.equal(app.stepFindIndex(1, 4, 1), 2);
		assert.equal(app.stepFindIndex(0, 0, 1), 0);
	});
});

const heading = (level, text, collapseId) => ({ type: 'heading', attrs: { level, collapsible: Boolean(collapseId), collapseId: collapseId ?? null }, content: [{ type: 'text', text }] });
const paragraph = (text) => ({ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] });

describe('opening collapsed sections for a visit', () => {
	const blocks = [
		paragraph('intro'),
		heading(2, 'Filters', 'h-filters'),
		paragraph('change the filter'),
		heading(3, 'Spares', 'h-spares'),
		paragraph('spare filter in the cupboard'),
		heading(2, 'Thermostat', 'h-thermo'),
		paragraph('batteries are AA'),
	];
	const collapsed = new Set(['h-filters', 'h-spares', 'h-thermo']);

	it('opens every collapsed heading above a match, at any depth, and nothing else', () => {
		const hits = new Set([4]); // only the spare-filter paragraph
		const opened = app.collapsedHeadingsHidingMatches(blocks, (index) => hits.has(index), (id) => collapsed.has(id));
		assert.deepEqual(opened.sort(), ['h-filters', 'h-spares']);
	});

	it('a match in a heading itself only needs the headings above it', () => {
		const hits = new Set([3]); // the "Spares" heading text
		assert.deepEqual(app.collapsedHeadingsHidingMatches(blocks, (index) => hits.has(index), (id) => collapsed.has(id)), ['h-filters']);
	});

	it('leaves sections that are already open alone', () => {
		const hits = new Set([2]);
		assert.deepEqual(app.collapsedHeadingsHidingMatches(blocks, (index) => hits.has(index), () => false), []);
	});
});

describe('positions inside the rich-text editor', () => {
	const schema = app.getSchemaForVariant('full');
	const doc = schema.nodeFromJSON({
		type: 'doc',
		content: [
			paragraph('Change the filter first.'),
			{ type: 'paragraph', content: [{ type: 'text', text: 'The ' }, { type: 'text', text: 'Fil', marks: [{ type: 'bold' }] }, { type: 'text', text: 'ter slot' }] },
			{ type: 'bulletList', content: [{ type: 'listItem', content: [paragraph('spare filter')] }] },
		],
	});

	it('marks the right characters, even across formatting and inside lists', () => {
		const matches = app.collectDocFindMatches(doc, 'filter');
		assert.equal(matches.length, 3);
		for (const match of matches) assert.equal(doc.textBetween(match.from, match.to).toLowerCase(), 'filter');
		assert.deepEqual(matches.map((match) => match.blockIndex), [0, 1, 2]);
	});

	it('finds nothing with no query', () => {
		assert.deepEqual(app.collectDocFindMatches(doc, ''), []);
	});
});
