import { encodeNote, noteColor } from './encodeNote';
import { markFilesQueued, NOTES_PER_BATCH, prepareImport, sendImportBatch } from './importApi';
import type { ParsedImport, ParsedNote } from './ImportTypes';
import { breathe } from './readFiles';
import type { ImportServices } from './importServices';

// ─────────────────────────────────────────────────────────────────────────────
// Saving an import.
//
// It's built to be cut off. Notes go up in batches; each batch's photos go into the same upload queue
// a photo you take yourself does, which lives on the device and carries on after a reload. If the tab
// dies half way, importing the same export again skips the notes that made it, queues any photos that
// didn't, and does the rest.
// ─────────────────────────────────────────────────────────────────────────────

export type ImportTarget =
	| { kind: 'new'; name: string }
	/** `sourceLabel`: put this label on every imported note, so they can be found among the ones already there. */
	| { kind: 'existing'; workspaceId: string; sourceLabel?: string };
export type ImportProgress = { done: number; total: number };

export type ImportResult = {
	importId: string;
	workspaceId: string;
	saved: number;
	/** Already in the workspace from an earlier import, so left as they are. */
	alreadyHere: number;
	/** Titles of notes that couldn't be saved. */
	failed: string[];
	filesQueued: number;
	/** Names of photos and files that couldn't be read or are over the size limit. */
	filesLeftOut: string[];
};

export type ImportOptions = {
	parsed: ParsedImport;
	target: ImportTarget;
	userId: string;
	deviceId: string;
	onProgress?: (progress: ImportProgress) => void;
	signal?: AbortSignal;
};

// Colours and pins live in the person's preferences, which the server caps at 1000 of each. Go over
// and every later colour change gets refused, so a very colourful import keeps its colours in the
// notes instead, where a note without a preference looks next.
const PREFERENCE_ROOM = 900;

function toBase64(bytes: Uint8Array): string {
	let binary = '';
	// In pieces: spreading a long note into one call overflows the stack.
	for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
	return btoa(binary);
}

const sameName = (name: string): string => name.trim().toLocaleLowerCase();

export async function runImport(options: ImportOptions, services: ImportServices): Promise<ImportResult> {
	const { parsed, target, userId, signal, onProgress } = options;
	// The "where did these come from" label rides along as one more label on every note, so it's
	// found by name and undone by exactly the same code as the labels the notes brought. It's only
	// MADE once we know at least one note is new, though: notes that are here already from an earlier
	// import are left alone, and a label on nothing is just clutter in the sidebar.
	const sourceLabel = target.kind === 'existing' ? target.sourceLabel?.trim() ?? '' : '';
	const notes = sourceLabel
		? parsed.notes.map((note) => ({ ...note, labels: [...note.labels, sourceLabel] }))
		: parsed.notes;
	const workspaceId = target.kind === 'existing' ? target.workspaceId : await services.createWorkspace(target.name, signal);
	const importId = services.newId();

	// "Home" and "home" are one label. It gets the spelling of the note touched last, which comes first.
	const labels = [...new Map(parsed.notes.flatMap((note) => note.labels).reverse().map((name) => [sameName(name), name])).values()].reverse();
	const collections = [...new Map(notes.filter((note) => note.collectionPath.length > 0).map((note) => [JSON.stringify(note.collectionPath), note.collectionPath])).values()];
	const prepared = await prepareImport({ importId, workspaceId, source: parsed.platform, labels, collections, sourceKeys: notes.map((note) => note.sourceKey) }, signal);
	const labelIds = new Map(labels.map((name, index) => [sameName(name), prepared.labelIds[index]]));
	const collectionIds = new Map(collections.map((path, index) => [JSON.stringify(path), prepared.collectionIds[index]]));

	const result: ImportResult = { importId, workspaceId, saved: 0, alreadyHere: 0, failed: [], filesQueued: 0, filesLeftOut: [] };
	let done = 0;
	const step = (count: number): void => {
		done += count;
		onProgress?.({ done, total: notes.length });
	};

	const queueFiles = async (note: ParsedNote, noteId: string): Promise<void> => {
		const outcome = await services.queueFiles({ userId, docId: `${workspaceId}:${noteId}`, files: note.files });
		result.filesQueued += outcome.queued;
		result.filesLeftOut.push(...outcome.leftOut);
	};

	const existing = new Map(prepared.existing.map((item) => [item.sourceKey, item]));
	const unfinished: string[] = [];
	for (const note of notes) {
		const here = existing.get(note.sourceKey);
		if (!here) continue;
		result.alreadyHere += 1;
		// Saved last time, but the tab went before its photos were safe.
		if (here.filesPending && note.files.length > 0) {
			await queueFiles(note, here.noteId);
			unfinished.push(here.noteId);
		}
	}
	if (unfinished.length > 0) await markFilesQueued(importId, unfinished, signal);
	step(result.alreadyHere);

	// Links point at the id a note was going to get. For one that's here already, that's the id it has.
	const keptIds = new Map(notes.filter((note) => existing.has(note.sourceKey)).map((note) => [note.noteId, existing.get(note.sourceKey)!.noteId]));
	const fresh = notes.filter((note) => !existing.has(note.sourceKey));
	if (sourceLabel && fresh.length > 0 && !labelIds.has(sameName(sourceLabel))) {
		// Same request again, now just for this one label. The server keeps adding to what the import
		// made, so undoing it still takes the label away.
		const again = await prepareImport({ importId, workspaceId, source: parsed.platform, labels: [sourceLabel], collections: [], sourceKeys: [] }, signal);
		labelIds.set(sameName(sourceLabel), again.labelIds[0]);
	}
	const colorInNote = fresh.filter((note) => noteColor(note)).length + services.colorCount() > PREFERENCE_ROOM;

	// Last batch first. New notes go to the top of the list, so the one sent last ends up highest.
	for (let end = fresh.length; end > 0; end -= NOTES_PER_BATCH) {
		signal?.throwIfAborted();
		const batch = fresh.slice(Math.max(0, end - NOTES_PER_BATCH), end);
		const ready = batch.flatMap((note) => {
			try {
				const state = encodeNote(keptIds.size > 0 ? withLinks(note, keptIds) : note, {
					userId,
					labelIds: note.labels.map((name) => labelIds.get(sameName(name)) ?? '').filter(Boolean),
					collectionId: collectionIds.get(JSON.stringify(note.collectionPath)) ?? null,
					colorInNote,
				});
				return [{ noteId: note.noteId, sourceKey: note.sourceKey, state: toBase64(state), hasFiles: note.files.length > 0 }];
			} catch (error) {
				console.error('[import] could not build a note', error);
				result.failed.push(note.title);
				return [];
			}
		});
		const answer = ready.length > 0 ? await sendImportBatch({ importId, notes: ready }, signal) : { savedNoteIds: [], errors: [] };
		const saved = new Set(answer.savedNoteIds);
		result.saved += saved.size;
		result.failed.push(...ready.filter((item) => !saved.has(item.noteId)).map((item) => batch.find((note) => note.noteId === item.noteId)!.title));

		const savedNotes = batch.filter((note) => saved.has(note.noteId));
		const withFiles = savedNotes.filter((note) => note.files.length > 0);
		for (const note of withFiles) await queueFiles(note, note.noteId);
		if (withFiles.length > 0) await markFilesQueued(importId, withFiles.map((note) => note.noteId), signal);
		services.savePreferences({
			deviceId: options.deviceId,
			colors: colorInNote ? [] : savedNotes.flatMap((note) => { const color = noteColor(note); return color ? [{ noteId: note.noteId, color }] : []; }),
			pinnedDocIds: savedNotes.filter((note) => note.pinned).map((note) => `${workspaceId}:${note.noteId}`),
		});
		step(batch.length);
		await breathe();
	}
	return result;
}

/** The same note with its links pointing at notes that were imported earlier. */
function withLinks(note: ParsedNote, ids: ReadonlyMap<string, string>): ParsedNote {
	const fix = <T>(value: T): T => {
		if (Array.isArray(value)) return value.map(fix) as T;
		if (!value || typeof value !== 'object') return value;
		const node = value as Record<string, unknown>;
		if (node.type === 'reference') {
			const attrs = node.attrs as { id: string };
			return { ...node, attrs: { ...attrs, id: ids.get(attrs.id) ?? attrs.id } } as T;
		}
		return Object.fromEntries(Object.entries(node).map(([key, child]) => [key, fix(child)])) as T;
	};
	return { ...note, richContent: fix(note.richContent), items: note.items?.map((item) => ({ ...item, richContent: fix(item.richContent) })) };
}
