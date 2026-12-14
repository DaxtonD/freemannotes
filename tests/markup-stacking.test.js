'use strict';

// Bring to front / Send to back (shared by PDF markup and drawings): markup stacks by `order` when it
// has one and by createdAt when it doesn't, restacking moves a selection as a group, and the
// Ctrl+Shift+] / Ctrl+Shift+[ shortcuts reach it.

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { compareMarkupStack, markupStackKey, restackOrders } = require('../src/components/NoteDocuments/markup/markupTypes.ts');
const { handleMarkupKeyDown } = require('../src/components/NoteDocuments/markup/markupKeyboard.ts');

const box = (id, createdAt, order) => ({ id, kind: 'rect', page: 1, color: '#111827', width: 3, x: 0, y: 0, w: 10, h: 10, createdAt, updatedAt: createdAt, ...(order === undefined ? {} : { order }) });
const stack = (items) => items.slice().sort(compareMarkupStack).map((item) => item.id);

describe('markup stacking', () => {
	it('stacks by createdAt with no order, and by order when there is one', () => {
		assert.deepEqual(stack([box('b', 20), box('a', 10), box('c', 30)]), ['a', 'b', 'c']);
		assert.deepEqual(stack([box('b', 20), box('a', 10, 99), box('c', 30)]), ['b', 'c', 'a']);
		// A broken order falls back to createdAt rather than throwing the stack out.
		assert.equal(markupStackKey(box('a', 10, Number.NaN)), 10);
		assert.equal(markupStackKey(box('a', 10, 'top')), 10);
	});

	it('breaks ties by id, so every device agrees', () => {
		assert.deepEqual(stack([box('y', 5), box('x', 5)]), ['x', 'y']);
	});

	it('brings a selection to the front as a group, keeping its own order', () => {
		const items = [box('a', 10), box('b', 20), box('c', 30), box('d', 40)];
		const orders = restackOrders(items, new Set(['a', 'b']), 'front');
		assert.deepEqual([...orders.keys()], ['a', 'b']);
		const moved = items.map((item) => (orders.has(item.id) ? { ...item, order: orders.get(item.id) } : item));
		assert.deepEqual(stack(moved), ['c', 'd', 'a', 'b']);
	});

	it('sends a selection to the back as a group, keeping its own order', () => {
		const items = [box('a', 10), box('b', 20), box('c', 30), box('d', 40)];
		const orders = restackOrders(items, new Set(['c', 'd']), 'back');
		const moved = items.map((item) => (orders.has(item.id) ? { ...item, order: orders.get(item.id) } : item));
		assert.deepEqual(stack(moved), ['c', 'd', 'a', 'b']);
	});

	it('changes nothing for an empty selection', () => {
		assert.equal(restackOrders([box('a', 10)], new Set(), 'front').size, 0);
	});
});

describe('stacking shortcuts', () => {
	globalThis.HTMLElement = globalThis.HTMLElement || class HTMLElement {};
	const noop = () => undefined;
	const press = (code, selectionSize) => {
		const calls = [];
		const event = { key: code === 'BracketRight' ? '}' : '{', code, ctrlKey: true, metaKey: false, shiftKey: true, altKey: false, target: null, preventDefault: noop };
		const handled = handleMarkupKeyDown(event, {
			tool: 'select', poly: null, cancelCalibration: noop, typingNote: false, commitText: noop,
			selectionSize, singleSelection: selectionSize === 1, clearSelection: noop, closePanel: () => false,
			leaveMarkup: noop, undo: noop, redo: noop, selectAll: noop, copy: noop, cut: noop, paste: noop,
			deleteSelection: noop, nudge: noop, restack: (direction) => calls.push(direction), selectTool: noop, toolKeys: {},
		});
		return { handled, calls };
	};

	it('Ctrl+Shift+] brings to front and Ctrl+Shift+[ sends to back', () => {
		assert.deepEqual(press('BracketRight', 1), { handled: true, calls: ['front'] });
		assert.deepEqual(press('BracketLeft', 2), { handled: true, calls: ['back'] });
	});

	it('does nothing with nothing selected', () => {
		assert.deepEqual(press('BracketRight', 0), { handled: false, calls: [] });
	});
});
