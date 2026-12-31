'use strict';

// Two text-editor fixes, on real ProseMirror documents built from the editor's own extensions:
// - the code button turns just the cursor's line into code when the paragraph holds several lines
//   (core/codeBlockLine.ts); it used to take the line under an empty line along too;
// - a phone's delete key at the start of a checklist item removes its checkbox
//   (core/taskItemDeleteBackward.ts); Android sends no Backspace key, so it did nothing.
//
// Run individually:  node --test tests/editor-line-fixes.test.js

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { getSchema } = require('@tiptap/core');
const StarterKit = require('@tiptap/starter-kit').default;
const TaskList = require('@tiptap/extension-task-list').default;
const TaskItem = require('@tiptap/extension-task-item').default;
const { EditorState, TextSelection } = require('@tiptap/pm/state');
const { toggleCodeBlockOnLines } = require('../src/core/codeBlockLine.ts');
const { liftTaskItemOnDeleteBackward } = require('../src/core/taskItemDeleteBackward.ts');

const schema = getSchema([StarterKit, TaskList, TaskItem.configure({ nested: true })]);
const text = (value) => ({ type: 'text', text: value });
const br = { type: 'hardBreak' };
const p = (...content) => ({ type: 'paragraph', content: content.length ? content : undefined });

/** A state whose cursor sits at `cursor`, found as the position just after the first text `where`. */
function stateOf(json, place) {
	const doc = schema.nodeFromJSON({ type: 'doc', content: json });
	return EditorState.create({ doc, selection: TextSelection.create(doc, place(doc)) });
}
function run(state) {
	let next = state;
	const handled = toggleCodeBlockOnLines(state, (tr) => { next = state.apply(tr); });
	return { handled, state: next };
}
const blocks = (state) => {
	const out = [];
	state.doc.forEach((node) => out.push(`${node.type.name}:${node.textContent}`));
	return out;
};

describe('the code button, by lines', () => {
	it('an empty line between two lines of text becomes an empty code block, and the line under it stays text', () => {
		const state = stateOf([p(text("This is the lua code I'm working on:")), p(br, text('What do you think of this code?'))], (doc) => doc.child(0).nodeSize + 1);
		const { handled, state: after } = run(state);
		assert.equal(handled, true);
		assert.deepEqual(blocks(after), ["paragraph:This is the lua code I'm working on:", 'codeBlock:', 'paragraph:What do you think of this code?']);
		assert.equal(after.selection.$from.parent.type.name, 'codeBlock', 'the cursor is in the code block, ready to type');
	});

	it('the middle line of three becomes code; the lines above and below stay text', () => {
		const state = stateOf([p(text('one'), br, text('two'), br, text('three'))], () => 1 + 3 + 1 + 1);
		assert.deepEqual(blocks(run(state).state), ['paragraph:one', 'codeBlock:two', 'paragraph:three']);
	});

	it('the first line, and the last line, each on their own', () => {
		const first = stateOf([p(text('one'), br, text('two'))], () => 2);
		assert.deepEqual(blocks(run(first).state), ['codeBlock:one', 'paragraph:two']);
		const last = stateOf([p(text('one'), br, text('two'))], () => 1 + 3 + 1 + 2);
		assert.deepEqual(blocks(run(last).state), ['paragraph:one', 'codeBlock:two']);
	});

	it('selected lines go into one code block together, and the rest stays text', () => {
		const doc = schema.nodeFromJSON({ type: 'doc', content: [p(text('one'), br, text('two'), br, text('three'))] });
		const state = EditorState.create({ doc, selection: TextSelection.create(doc, 2, 1 + 3 + 1 + 2) });
		const result = blocks(run(state).state);
		assert.equal(result.length, 2);
		assert.match(result[0], /^codeBlock:one\n?two$/);
		assert.equal(result[1], 'paragraph:three');
	});

	it('leaves a paragraph of one line, or a code block, to the stock command', () => {
		assert.equal(run(stateOf([p(text('just one line'))], () => 3)).handled, false);
		const doc = schema.nodeFromJSON({ type: 'doc', content: [{ type: 'codeBlock', content: [text('x = 1')] }] });
		assert.equal(toggleCodeBlockOnLines(EditorState.create({ doc, selection: TextSelection.create(doc, 2) })), false);
	});
});

describe("a phone's delete key at the start of a checklist item", () => {
	const list = (...items) => ({ type: 'taskList', content: items.map((label) => ({ type: 'taskItem', attrs: { checked: false }, content: [p(text(label))] })) });
	const del = (inputType = 'deleteContentBackward') => {
		const event = { inputType, prevented: false, preventDefault() { this.prevented = true; } };
		return event;
	};
	function press(state, event) {
		const view = { state, dispatch(tr) { view.state = view.state.apply(tr); } };
		const handled = liftTaskItemOnDeleteBackward(view, event);
		return { handled, state: view.state };
	}
	// Position of the start of the n-th item's text (0-based) in a single task list at the top.
	const itemStart = (doc, n) => {
		let pos = 1;
		for (let i = 0; i < n; i += 1) pos += doc.child(0).child(i).nodeSize;
		return pos + 2;
	};

	it('takes the checkbox away and keeps the text', () => {
		const state = stateOf([list('milk', 'eggs')], (doc) => itemStart(doc, 1));
		const event = del();
		const { handled, state: after } = press(state, event);
		assert.equal(handled, true);
		assert.equal(event.prevented, true, 'the browser does nothing more with it');
		assert.deepEqual(blocks(after), ['taskList:milk', 'paragraph:eggs']);
	});

	it('does nothing anywhere else: mid-item, another kind of input, a selection, an ordinary line', () => {
		const mid = stateOf([list('milk')], (doc) => itemStart(doc, 0) + 2);
		assert.equal(press(mid, del()).handled, false);
		const start = stateOf([list('milk')], (doc) => itemStart(doc, 0));
		assert.equal(press(start, del('insertText')).handled, false);
		const doc = schema.nodeFromJSON({ type: 'doc', content: [list('milk')] });
		const selected = EditorState.create({ doc, selection: TextSelection.create(doc, itemStart(doc, 0), itemStart(doc, 0) + 2) });
		assert.equal(press(selected, del()).handled, false);
		const plain = stateOf([p(text('hello'))], () => 1);
		const event = del();
		assert.equal(press(plain, event).handled, false);
		assert.equal(event.prevented, false, 'left to the browser');
	});
});
