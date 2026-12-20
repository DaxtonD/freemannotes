import * as Y from 'yjs';
import { NOTE_COLOR_TOKENS, type NoteColorToken } from '../noteColors';
import { initChecklistNoteDoc, initTextNoteDoc, setNoteCreatedBy } from '../noteModel';
import { getPlainTextFromRichJson } from '../richText';
import type { ParsedNote } from './ImportTypes';

const VALID_COLORS = new Set<string>(NOTE_COLOR_TOKENS.map((token) => token.id));

export const noteColor = (note: ParsedNote): NoteColorToken | null => (
	note.colorToken && VALID_COLORS.has(note.colorToken) ? note.colorToken as NoteColorToken : null);

export type EncodeDetails = {
	userId: string | null;
	labelIds: readonly string[];
	collectionId: string | null;
	/** Keep the colour in the note itself rather than in this person's preferences. */
	colorInNote: boolean;
};

/** A note, ready to save: the same document the editor would have made, with its own history. */
export function encodeNote(note: ParsedNote, details: EncodeDetails): Uint8Array {
	const doc = new Y.Doc();
	if (note.type === 'checklist') {
		const doneAt = note.updatedAt ?? note.createdAt ?? null;
		initChecklistNoteDoc(doc, note.title, (note.items ?? []).map((item) => ({ ...item, completedAt: item.completed ? item.completedAt ?? doneAt : null })), note.webLinks);
	} else {
		const rich = note.richContent ?? null;
		initTextNoteDoc(doc, note.title, rich ? getPlainTextFromRichJson(rich, 'full') : '', rich, note.webLinks);
	}
	const now = Date.now();
	const createdAt = note.createdAt ?? note.updatedAt ?? now;
	const updatedAt = note.updatedAt ?? createdAt;
	const meta = doc.getMap<unknown>('metadata');
	doc.transact(() => {
		meta.set('createdAt', createdAt);
		meta.set('updatedAt', updatedAt);
		meta.set('lastAccessedAt', new Date(updatedAt).toISOString());
		meta.set('labelIds', [...details.labelIds]);
		meta.set('collectionId', details.collectionId);
		if (note.archived) {
			meta.set('archived', true);
			meta.set('archivedAt', new Date(updatedAt).toISOString());
		}
		if (details.colorInNote) meta.set('colorToken', noteColor(note));
	});
	setNoteCreatedBy(doc, details.userId);
	return Y.encodeStateAsUpdate(doc);
}
