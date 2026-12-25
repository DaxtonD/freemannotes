// ─────────────────────────────────────────────────────────────────────────────
// Notes to and from Markdown for the access-key script (scripts/notes/notes-cli.cjs), with the app's
// own code: the same converter the importer and "Export note" use, and the same note makers the
// editor uses. Bundled by esbuild when the script runs; nothing here ships in the app.
//
// The server checks every change this makes (server/accessKeyNotes.js): it may only touch a note's
// title, text and checklist. So nothing in here may set metadata, and a change is always made on
// the copy the server just sent, as a Yjs update on top of it.
// ─────────────────────────────────────────────────────────────────────────────

import type { JSONContent } from '@tiptap/core';
import * as Y from 'yjs';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import { noteToMarkdown, readNoteKind } from '../../src/core/export/noteFile';
import { readChecklist } from '../../src/core/import/platforms/markdownNote';
import { markdownLineToJson, markdownToNoteJson } from '../../src/core/markdown/fromMarkdown';
import { initChecklistNoteDoc, initTextNoteDoc, makeNoteId, type ChecklistItemData } from '../../src/core/noteModel';
import {
	ensureChecklistItemRichContent,
	getPlainTextFromRichJson,
	replaceRichFragmentFromJson,
	syncChecklistItemPlainText,
	syncTextNotePlainText,
} from '../../src/core/richText';

type Item = ChecklistItemData & { richContent: JSONContent };

const toBase64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64');

function docOf(state: string): Y.Doc {
	// Kept garbage, so the update below never carries a struct the server can't place.
	const doc = new Y.Doc({ gc: false });
	Y.applyUpdate(doc, new Uint8Array(Buffer.from(state, 'base64')));
	return doc;
}

/** Task lines become rows as they are; any other line becomes an unticked row. */
function readItems(markdown: string): Item[] {
	const tasks = readChecklist(markdown);
	if (tasks) return tasks.map((task) => ({ ...task, richContent: task.richContent ?? markdownLineToJson(task.text) }));
	return markdown.split('\n')
		.map((line) => line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').trim())
		.filter(Boolean)
		.map((line) => ({ id: makeNoteId('item'), text: '', completed: false, parentId: null, richContent: markdownLineToJson(line) }));
}

const plainOf = (item: Item): string => getPlainTextFromRichJson(item.richContent, 'minimal').trim();

/** A new note, as the editor would have made it. The server fills in who made it, and when. */
export function newNoteState(kind: 'text' | 'checklist', title: string, markdown: string): string {
	const doc = new Y.Doc();
	if (kind === 'checklist') {
		initChecklistNoteDoc(doc, title, readItems(markdown));
	} else {
		const rich = markdownToNoteJson(markdown);
		initTextNoteDoc(doc, title, getPlainTextFromRichJson(rich, 'full'), rich);
	}
	return toBase64(Y.encodeStateAsUpdate(doc));
}

export function noteStateToMarkdown(state: string): string {
	return noteToMarkdown(docOf(state));
}

export function noteKind(state: string): string {
	return readNoteKind(docOf(state));
}

function insertRow(checklist: Y.Array<Y.Map<unknown>>, index: number, item: Item, parentId: string | null): void {
	const row = new Y.Map<unknown>();
	row.set('id', item.id);
	row.set('text', plainOf(item));
	row.set('completed', item.completed);
	row.set('parentId', parentId);
	row.set('countValue', null);
	row.set('completedAt', item.completed ? Date.now() : null);
	checklist.insert(index, [row]);
	// After it's in the array: a detached nested type can lose its content (noteModel.ts says why).
	const fragment = ensureChecklistItemRichContent(row as Y.Map<any>);
	replaceRichFragmentFromJson(fragment, item.richContent, 'minimal');
	syncChecklistItemPlainText(row as Y.Map<any>, fragment);
}

/**
 * Makes the checklist match the Markdown, keeping every row whose words haven't changed: the same
 * row, so nobody's open copy sees it vanish and come back. A row somebody has ticked stays ticked
 * even if the Markdown says otherwise (the script's copy is older than their phone's).
 */
function replaceChecklist(doc: Y.Doc, items: Item[]): void {
	const checklist = doc.getArray<Y.Map<unknown>>('checklist');
	const idFor = new Map<string, string>();
	let at = 0;
	for (const item of items) {
		const words = plainOf(item);
		let found = -1;
		for (let index = at; index < checklist.length; index += 1) {
			if (String(checklist.get(index).get('text') ?? '').trim() === words) {
				found = index;
				break;
			}
		}
		if (found === -1) {
			insertRow(checklist, at, item, item.parentId ? idFor.get(item.parentId) ?? null : null);
			idFor.set(item.id, item.id);
			at += 1;
			continue;
		}
		if (found > at) checklist.delete(at, found - at);
		const row = checklist.get(at);
		idFor.set(item.id, String(row.get('id') ?? item.id));
		const parentId = item.parentId ? idFor.get(item.parentId) ?? null : null;
		if ((row.get('parentId') ?? null) !== parentId) row.set('parentId', parentId);
		if (item.completed && row.get('completed') !== true) {
			row.set('completed', true);
			row.set('completedAt', Date.now());
		}
		at += 1;
	}
	if (checklist.length > at) checklist.delete(at, checklist.length - at);
}

function appendChecklist(doc: Y.Doc, items: Item[]): void {
	const checklist = doc.getArray<Y.Map<unknown>>('checklist');
	for (const item of items) insertRow(checklist, checklist.length, item, item.parentId);
}

function writeText(doc: Y.Doc, markdown: string, mode: 'replace' | 'append'): void {
	const fragment = doc.getXmlFragment('contentRich');
	const added = markdownToNoteJson(markdown);
	let next = added;
	if (mode === 'append') {
		const current = yXmlFragmentToProsemirrorJSON(fragment) as JSONContent;
		next = { type: 'doc', content: [...(current.content ?? []), ...(added.content ?? [])] };
	}
	// Diffs against what's there, so an append only adds (richText.ts says why that matters).
	replaceRichFragmentFromJson(fragment, next, 'full');
	syncTextNotePlainText(doc, fragment);
}

/** The change to send, as an update on top of `state`. */
export function changeNote(state: string, change: { title?: string; markdown?: string; mode: 'replace' | 'append' }): string {
	const doc = docOf(state);
	const before = Y.encodeStateVector(doc);
	const kind = readNoteKind(doc);
	doc.transact(() => {
		if (change.title != null) {
			const title = doc.getText('title');
			if (title.toString() !== change.title) {
				title.delete(0, title.length);
				title.insert(0, change.title);
			}
		}
		if (change.markdown == null) return;
		if (kind === 'checklist') {
			const items = readItems(change.markdown);
			if (change.mode === 'append') appendChecklist(doc, items);
			else replaceChecklist(doc, items);
		} else {
			writeText(doc, change.markdown, change.mode);
		}
	});
	return toBase64(Y.encodeStateAsUpdate(doc, before));
}
