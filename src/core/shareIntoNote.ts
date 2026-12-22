import * as Y from 'yjs';
import { removeCompletedDuplicates } from './checklistDuplicates';
import { addNotePreviewLinkToDoc, getNotePreviewLinksFromDoc } from './noteLinks';
import { hasRenderableNoteContent } from './noteRenderable';
import { ensureTextNoteRichContent, syncTextNotePlainText, TEXT_NOTE_RICH_FIELD } from './richText';

// Something shared from another app (sharedInbox.ts makes the draft) going into a note that already
// exists, instead of into a new one. The photos and documents go through the upload queues by docId
// (shareDraftFiles.ts) like they do for a new note; this file is the part that writes into the note
// itself: the text and the links.
//
// Everything here ADDS. Nothing already in the note is rewritten, re-laid or cleared, because the
// note may be open on somebody else's phone right now. That rules out the easy way of appending to a
// text note (read the whole thing, add a paragraph, write it all back): even with y-prosemirror's
// diffing, that touches every node it decides isn't "equal", and a node somebody is typing in is
// exactly the one that won't be. So text goes in as brand-new paragraph elements inserted after the
// last one, and checklist lines as brand-new rows pushed onto the end of the array.
//
// The caller must not call this on a note that is still an empty stub on this device (the server's
// copy hasn't arrived). An insert into an empty fragment is concurrent with the server's content, so
// "the end" can merge to the top, and the note's type isn't even known yet. useShareIntoNote waits
// for the real content first (waitForRealNote, below).

/** What a share can put into a note, by note type. */
export type ShareContent = {
	body: string;
	links: readonly string[];
	images: readonly unknown[];
	documents: readonly unknown[];
};

export type ShareIntoNoteResult = {
	/** Paragraphs (text note) or rows (checklist) added. */
	added: number;
	/** Preview links added that the note didn't already have. */
	links: number;
	/** Completed checklist rows cleared because a shared line said the same thing. */
	cleared: number;
};

// "- Milk", "* Milk", "• Milk", "[ ] Milk", "- [ ] Milk", "[x] Milk": a list copied out of another
// app carries its own bullets, and our rows already have checkboxes.
const LINE_MARKER = /^\s*(?:[-*•‣◦·]\s+)?(?:\[[ xX]?\]\s*)?/;

/** One checklist row per line of shared text: blank lines skipped, bullets and boxes taken off. */
export function shareLinesForChecklist(body: string): string[] {
	return String(body ?? '')
		.replace(/\r\n?/g, '\n')
		.split('\n')
		.map((line) => line.replace(LINE_MARKER, '').trim())
		.filter((line) => line.length > 0);
}

/** The lines of shared text as text-note paragraphs. Blank lines inside stay; outer ones don't. */
function shareParagraphs(body: string): string[] {
	const lines = String(body ?? '').replace(/\r\n?/g, '\n').split('\n');
	while (lines.length > 0 && lines[0].trim() === '') lines.shift();
	while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();
	return lines;
}

/** True when the share has text or links: things only a text note or a checklist can hold. */
export function shareHasText(share: Pick<ShareContent, 'body' | 'links'>): boolean {
	return String(share.body ?? '').trim().length > 0 || share.links.length > 0;
}

/**
 * Whether a note of this type can take the share. Drawings hold photos and documents but no text,
 * so a share with any text or links greys them out rather than quietly dropping half of it.
 */
export function canShareIntoType(share: ShareContent, type: string | null | undefined): boolean {
	if (type === 'text' || type === 'checklist') return true;
	if (type === 'drawing') return !shareHasText(share) && (share.images.length > 0 || share.documents.length > 0);
	return false;
}

function isEmptyParagraph(node: unknown): boolean {
	return node instanceof Y.XmlElement && node.nodeName === 'paragraph' && node.length === 0;
}

function appendParagraphs(doc: Y.Doc, lines: readonly string[]): number {
	if (lines.length === 0) return 0;
	// A note never opened since rich text arrived only has its plain copy; this seeds the rich one
	// from it (it does nothing when both are empty, which a real note never is).
	ensureTextNoteRichContent(doc);
	const fragment = doc.getXmlFragment(TEXT_NOTE_RICH_FIELD);
	const paragraphs = lines.map((line) => {
		const paragraph = new Y.XmlElement('paragraph');
		if (line.length > 0) {
			const text = new Y.XmlText();
			text.insert(0, line);
			paragraph.insert(0, [text]);
		}
		return paragraph;
	});
	// A note that is nothing but one empty line (a blank note) would otherwise start with a gap.
	// Going in front of that line instead of deleting it keeps this an insert-only change.
	const children = fragment.toArray();
	const at = children.length === 1 && isEmptyParagraph(children[0]) ? 0 : fragment.length;
	fragment.insert(at, paragraphs);
	syncTextNotePlainText(doc, fragment);
	return paragraphs.length;
}

function newRowId(): string {
	if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
	return `share-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function appendChecklistRows(doc: Y.Doc, lines: readonly string[]): { added: number; cleared: number } {
	if (lines.length === 0) return { added: 0, cleared: 0 };
	const checklist = doc.getArray<Y.Map<unknown>>('checklist');
	// The same fields NoteEditor's addChecklistItem writes. No rich fragment: the row seeds one from
	// `text` the first time an editor shows it (ensureChecklistItemRichContent), as imported rows do.
	const rows = lines.map((line) => {
		const row = new Y.Map<unknown>();
		row.set('id', newRowId());
		row.set('text', line);
		row.set('completed', false);
		row.set('parentId', null);
		row.set('countValue', null);
		return row;
	});
	checklist.push(rows);
	// As if each line had been typed: a shared "Milk" clears the ticked-off Milks, same as typing it.
	let cleared = 0;
	for (const row of rows) cleared += removeCompletedDuplicates(checklist, String(row.get('id')));
	return { added: rows.length, cleared };
}

function addLinks(doc: Y.Doc, links: readonly string[]): number {
	const before = getNotePreviewLinksFromDoc(doc).length;
	// addNotePreviewLinkToDoc skips a link the note already has.
	for (const link of links) addNotePreviewLinkToDoc(doc, link);
	return getNotePreviewLinksFromDoc(doc).length - before;
}

/** The note's own content is on this device: its type is known and it isn't an empty stub. */
export function isRealNote(doc: Y.Doc): boolean {
	return typeof doc.getMap('metadata').get('type') === 'string' && hasRenderableNoteContent(doc);
}

/**
 * Resolves true once the note's real content is on this device (straight away if it already is),
 * false if it can't arrive: offline, the connection drops while waiting, or the wait is called off.
 *
 * No timer. How long a note takes to arrive depends on the connection, and a number picked on a
 * fast one is a silent failure on a slow one. Waiting is ended by something real happening: the
 * content arriving, the browser going offline, or the user giving up (closing the screen, picking
 * another note), which aborts `signal`.
 */
export function waitForRealNote(doc: Y.Doc, options: { signal: AbortSignal; isOffline: () => boolean }): Promise<boolean> {
	if (isRealNote(doc)) return Promise.resolve(true);
	if (options.signal.aborted || options.isOffline()) return Promise.resolve(false);
	return new Promise((resolve) => {
		const finish = (value: boolean): void => {
			doc.off('update', onUpdate);
			options.signal.removeEventListener('abort', onAbort);
			if (typeof window !== 'undefined') window.removeEventListener('offline', onOffline);
			resolve(value);
		};
		const onUpdate = (): void => {
			if (isRealNote(doc)) finish(true);
		};
		const onAbort = (): void => finish(false);
		const onOffline = (): void => finish(false);
		doc.on('update', onUpdate);
		options.signal.addEventListener('abort', onAbort);
		if (typeof window !== 'undefined') window.addEventListener('offline', onOffline);
	});
}

/**
 * Adds a share's text and links to the end of an existing note, in one transaction. A text note gets
 * a paragraph per line; a checklist a row per line (see shareLinesForChecklist). Drawings take no
 * text, so they get nothing here: their photos and documents go through the upload queues.
 */
export function shareIntoNote(doc: Y.Doc, share: Pick<ShareContent, 'body' | 'links'>): ShareIntoNoteResult {
	const type = doc.getMap('metadata').get('type');
	const result: ShareIntoNoteResult = { added: 0, links: 0, cleared: 0 };
	if (type !== 'text' && type !== 'checklist') return result;
	doc.transact(() => {
		if (type === 'text') {
			result.added = appendParagraphs(doc, shareParagraphs(share.body));
		} else {
			const rows = appendChecklistRows(doc, shareLinesForChecklist(share.body));
			result.added = rows.added;
			result.cleared = rows.cleared;
		}
		result.links = addLinks(doc, share.links);
	});
	return result;
}
