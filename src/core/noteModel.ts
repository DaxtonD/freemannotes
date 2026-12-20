/**
 * noteModel.ts – Canonical note model layer.
 *
 * Defines the single authoritative `Note` shape that all note creation and
 * reading flows must go through. Provides factory functions for initializing
 * Yjs documents with the correct field layout, and a snapshot reader for
 * extracting a serializable Note from a live Y.Doc.
 *
 * Design goal: the Note interface maps cleanly to a future Postgres row –
 * every field is a primitive or a serializable structure. The Yjs-level
 * factory/reader functions handle CRDT-specific concerns (Y.Text, Y.Map,
 * Y.Array) so callers do not need to know the internal Yjs document shape.
 *
 * UI components must NOT manually construct note Yjs structures; they must
 * use the factory functions exported here.
 */

import * as Y from 'yjs';
import { writeNoteTrashedBy } from './noteAuthorFields';
import type { JSONContent } from '@tiptap/core';
import { NOTE_BANNER_METADATA_FIELD, hasSharedNoteBannerPreference, normalizeNoteBannerFile, readSharedNoteBannerFile } from './noteBanners';
import type { NoteColorToken } from './noteColors';
import { DEFAULT_DRAWING_BACKGROUND, readDrawingBackgroundColorFromMetadata } from './drawingBackground';
import {
	createRichTextDocFromPlainText,
	ensureChecklistItemRichContent,
	getChecklistItemRichPreviewJson,
	getPlainTextFromRichJson,
	getPlainTextFromRichFragment,
	getTextNoteRichPreviewJson,
	replaceRichFragmentFromJson,
	syncChecklistItemPlainText,
} from './richText';
import { normalizeChecklistCountValue } from './checklistCounts';
import { setNotePreviewLinksOnDoc } from './noteLinks';

// ────────────────────────────────────────────────────────────────────────────
// Types
// ────────────────────────────────────────────────────────────────────────────

/** The note content modes the application supports. */
export type NoteType = 'text' | 'checklist' | 'drawing';

/** Plain-data representation of a single checklist row. */
export interface ChecklistItemData {
	/** Unique identifier for this checklist item (UUID or fallback). */
	id: string;
	/** User-visible label text. */
	text: string;
	/** Whether the item has been marked as done. */
	completed: boolean;
	/** Optional parent row id for one-level nesting. */
	parentId: string | null;
	/** Optional count prefix for rows such as "1 - item". */
	countValue?: number | null;
	/** Ms timestamp of the last completion (null while unchecked). */
	completedAt?: number | null;
}

/**
 * Canonical note shape – the single source of truth for what constitutes a note.
 *
 * Every field is a serializable primitive or structure so the shape can be
 * round-tripped to JSON / Postgres without transformation. Live Yjs types
 * (Y.Text, Y.Array, Y.Map) are intentionally excluded from this interface;
 * use the factory and reader functions below to bridge between this model
 * and Yjs documents.
 */
export interface Note {
	/** Unique note identifier (UUID or prefixed fallback). */
	id: string;
	/** Discriminator controlling which editor/renderer is used. */
	type: NoteType;
	/** User-visible title. */
	title: string;
	/** Epoch-ms timestamp of initial creation. */
	createdAt: number;
	/** Epoch-ms timestamp of the most recent local mutation. */
	updatedAt: number;
	/**
	 * Soft-delete flag. When true the note has been "moved to trash" and
	 * should be hidden from the main grid. The note is not physically
	 * deleted from Yjs or Postgres — a server-side cleanup process
	 * permanently removes it after `deleteAfterDays` have elapsed.
	 */
	trashed: boolean;
	/** Archived notes stay out of the main grid but remain searchable. */
	archived: boolean;
	/** ISO-8601 timestamp recording when the note was archived, if any. */
	archivedAt: string | null;
	/**
	 * ISO-8601 timestamp recording when the note was moved to trash.
	 * null when the note is not trashed (trashed === false).
	 * Stored as a string (e.g. "2026-03-01T12:00:00.000Z") inside the
	 * Yjs metadata map and persisted through the normal Yjs→Postgres
	 * pipeline. Used by the server-side cleanup to determine retention expiry.
	 */
	trashedAt: string | null;
	/** Semantic color token applied to this note across all themes. */
	colorToken?: NoteColorToken | null;
	/** Shared note banner selection replicated through Yjs metadata. */
	bannerFile?: string | null;
	/** Whether the note has an explicit shared banner selection, including clears. */
	hasSharedBannerPreference?: boolean;
	/** Optional collection assignment for tree-based workspace organization. */
	collectionId: string | null;
	/** Zero or more label ids assigned to the note. */
	labelIds: string[];
	/** Optional reminder timestamp in ISO-8601 form. */
	reminderAt: string | null;
	/** When true, the note is pinned and should stay at the top of note lists. */
	isPinned: boolean;
	/** Most recent time the note was opened/viewed by the user. */
	lastAccessedAt: string;
	/** Linked standalone drawing note ids attached to this note. */
	drawingIds: string[];
	/** Canvas background color persisted with drawing notes. */
	drawingBackgroundColor?: string | null;
	/** Plain-text body. Present only when type === 'text'. */
	content?: string;
	/** Checklist rows. Present only when type === 'checklist'. */
	items?: ChecklistItemData[];
}

function normalizeOptionalId(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	const normalized = value.trim();
	return normalized.length > 0 ? normalized : null;
}

function normalizeIsoString(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	const normalized = value.trim();
	if (!normalized) return null;
	return Number.isFinite(Date.parse(normalized)) ? new Date(normalized).toISOString() : null;
}

function normalizeLabelIds(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	const seen = new Set<string>();
	const output: string[] = [];
	for (const entry of value) {
		if (typeof entry !== 'string') continue;
		const normalized = entry.trim();
		if (!normalized || seen.has(normalized)) continue;
		seen.add(normalized);
		output.push(normalized);
	}
	return output;
}

function normalizeDrawingIds(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	const seen = new Set<string>();
	const output: string[] = [];
	for (const entry of value) {
		if (typeof entry !== 'string') continue;
		const normalized = entry.trim();
		if (!normalized || seen.has(normalized)) continue;
		seen.add(normalized);
		output.push(normalized);
	}
	return output;
}

// ────────────────────────────────────────────────────────────────────────────
// ID generation
// ────────────────────────────────────────────────────────────────────────────

/**
 * Generate a unique note ID.
 *
 * Prefers `crypto.randomUUID()` for uniqueness guarantees in modern browsers.
 * Falls back to a timestamp + random suffix for older environments.
 *
 * @param prefix - Human-readable prefix baked into the fallback ID for
 *                 debuggability. Ignored when randomUUID is available.
 */
/**
 * Who created a note and who trashed it.
 *
 * The implementation lives in `noteAuthorFields.ts`, which imports nothing but Yjs so the rules can
 * be tested in plain Node - this file's import chain reaches React components and CSS modules and
 * cannot be loaded in a test at all. Re-exported here so callers have one place to import note
 * metadata helpers from.
 *
 * Read that module for WHY the actor belongs on the note instead of on a separate event. Short
 * version: the event is debounced and carries no note ids, so matching the two up needed a time
 * window, and the window was wrong on every connection it had not been tuned for.
 */
export {
	NOTE_CREATED_BY_FIELD,
	NOTE_TRASHED_BY_FIELD,
	readNoteCreatedBy,
	readNoteTrashedBy,
	setNoteCreatedBy,
} from './noteAuthorFields';

export function makeNoteId(prefix: string): string {
	if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
		return crypto.randomUUID();
	}
	return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

// ────────────────────────────────────────────────────────────────────────────
// Factory functions  (Y.Doc → canonical fields)
// ────────────────────────────────────────────────────────────────────────────

/**
 * Initialize a Y.Doc as a **text note** with the canonical field layout.
 *
 * This is the **only** sanctioned code path for creating text notes.
 * UI components must call this rather than writing Yjs structures directly.
 *
 * Fields written:
 *   - `title`     (Y.Text)       – note title
 *   - `content`   (Y.Text)       – note body text
 *   - `metadata`  (Y.Map)        – { type: 'text', createdAt, updatedAt }
 *
 * @param doc   - The Yjs document to populate. Must be empty or re-initializable.
 * @param title - Initial title string.
 * @param body  - Initial text content.
 */
export function initTextNoteDoc(doc: Y.Doc, title: string, body: string, richContent?: JSONContent | null, previewLinks?: readonly string[]): void {
	const now = Date.now();
	const nowIso = new Date(now).toISOString();
	doc.transact(() => {
		doc.getArray<string>('drawingIds');
		/* Title – replace any pre-existing text with the supplied value. */
		const yTitle = doc.getText('title');
		yTitle.delete(0, yTitle.length);
		yTitle.insert(0, title);

		/* Content body – same clear-and-write pattern. */
		const yContent = doc.getText('content');
		yContent.delete(0, yContent.length);
		yContent.insert(0, body);
		replaceRichFragmentFromJson(
			doc.getXmlFragment('contentRich'),
			richContent ?? createRichTextDocFromPlainText(body, 'full'),
			'full'
		);

		/* Metadata map – type discriminator + creation/update timestamps + trash state. */
		const metadata = doc.getMap<any>('metadata');
		metadata.set('type', 'text');
		metadata.set('createdAt', now);
		metadata.set('updatedAt', now);
		metadata.set('trashed', false);
		metadata.set('trashedAt', null);
		metadata.set('archived', false);
		metadata.set('archivedAt', null);
		metadata.set('colorToken', null);
		metadata.set(NOTE_BANNER_METADATA_FIELD, null);
		metadata.set('drawingBackgroundColor', DEFAULT_DRAWING_BACKGROUND);
		metadata.set('collectionId', null);
		metadata.set('labelIds', []);
		metadata.set('reminderAt', null);
		metadata.set('isPinned', false);
		metadata.set('lastAccessedAt', nowIso);
		setNotePreviewLinksOnDoc(doc, previewLinks || []);
	});
}

/**
 * Initialize a Y.Doc as a **checklist note** with the canonical field layout.
 *
 * This is the **only** sanctioned code path for creating checklist notes.
 * Individual checklist items are written into the doc's `checklist` Y.Array
 * as Y.Map entries, each carrying `id`, `text`, and `completed` fields.
 *
 * Fields written:
 *   - `title`     (Y.Text)              – note title
 *   - `checklist` (Y.Array<Y.Map<any>>) – checklist item rows
 *   - `metadata`  (Y.Map)               – { type: 'checklist', createdAt, updatedAt }
 *
 * @param doc   - The Yjs document to populate.
 * @param title - Initial title string.
 * @param items - Initial checklist rows.
 */
export function initChecklistNoteDoc(
	doc: Y.Doc,
	title: string,
	items: ReadonlyArray<ChecklistItemData & { richContent?: JSONContent | null }>,
	previewLinks?: readonly string[]
): void {
	const now = Date.now();
	const nowIso = new Date(now).toISOString();
	const yChecklist = doc.getArray<Y.Map<any>>('checklist');

	doc.transact(() => {
		doc.getArray<string>('drawingIds');
		/* Title – clear and write. */
		const yTitle = doc.getText('title');
		yTitle.delete(0, yTitle.length);
		yTitle.insert(0, title);

		/* Metadata – type discriminator + timestamps + trash state. */
		const metadata = doc.getMap<any>('metadata');
		metadata.set('type', 'checklist');
		metadata.set('createdAt', now);
		metadata.set('updatedAt', now);
		metadata.set('trashed', false);
		metadata.set('trashedAt', null);
		metadata.set('archived', false);
		metadata.set('archivedAt', null);
		metadata.set('colorToken', null);
		metadata.set(NOTE_BANNER_METADATA_FIELD, null);
		metadata.set('drawingBackgroundColor', DEFAULT_DRAWING_BACKGROUND);
		metadata.set('collectionId', null);
		metadata.set('labelIds', []);
		metadata.set('reminderAt', null);
		metadata.set('isPinned', false);
		metadata.set('lastAccessedAt', nowIso);
		setNotePreviewLinksOnDoc(doc, previewLinks || []);

		/* Clear any pre-existing checklist data (safety net for re-initialization). */
		if (yChecklist.length > 0) {
			yChecklist.delete(0, yChecklist.length);
		}

		/* Insert each item as a fully-constructed Y.Map within the same transaction. */
		for (const item of items) {
			const m = new Y.Map<any>();
			const itemRichContent = item.richContent ?? createRichTextDocFromPlainText(item.text);
			const plainText = String(item.text ?? '').length > 0
				? String(item.text)
				: getPlainTextFromRichJson(itemRichContent, 'minimal');
			m.set('id', item.id);
			m.set('text', plainText);
			m.set('completed', item.completed);
			m.set('parentId', typeof item.parentId === 'string' && item.parentId.trim().length > 0 ? item.parentId : null);
			m.set('countValue', normalizeChecklistCountValue(item.countValue));
			// Preserve a completion timestamp stamped during drafting (checked off
			// before the note was ever saved); fall back to `now` for a completed
			// item that somehow arrives without one, so it isn't sorted as if it
			// were completed before everything else in the completed section.
			m.set('completedAt', item.completed ? (Number.isFinite(Number(item.completedAt)) ? Number(item.completedAt) : now) : null);
			yChecklist.push([m]);

			// Populate nested rich content only after the map is attached to the checklist
			// array. Detached nested Yjs types can lose state during note creation, which
			// shows up as checklist rows with a checkbox but no visible label.
			replaceRichFragmentFromJson(
				ensureChecklistItemRichContent(m),
				itemRichContent,
				'minimal'
			);
			syncChecklistItemPlainText(m, ensureChecklistItemRichContent(m));
		}
	});
}

/**
 * Delete every completed row from a checklist note's Yjs `checklist` array in
 * one transaction — the "Remove completed items" more-menu action. Only rows
 * with `completed === true` are removed; an active (unchecked) row is never
 * deleted just because its parent happens to be completed — instead, any
 * surviving row whose `parentId` pointed at a just-deleted row gets its
 * `parentId` cleared (promoted to top-level), so the hierarchy stays valid.
 * Mirrors NoteEditor.tsx's pruneEmptyChecklistRows (same end-to-start delete +
 * dangling-parentId cleanup shape, keyed on `completed` instead of blank text).
 *
 * Works directly off a Y.Doc so it can be called both with the note open in
 * the editor and from the note grid's more-menu with no editor mounted at all
 * (matching NoteGrid.tsx's existing setChecklistCompletedState).
 *
 * @param doc - The Yjs document whose checklist to prune.
 */
export function removeCompletedChecklistItems(doc: Y.Doc): void {
	const checklist = doc.getArray<Y.Map<any>>('checklist');
	if (checklist.length === 0) return;
	const removedIds = new Set<string>();
	for (const item of checklist.toArray()) {
		if (!item.get('completed')) continue;
		const id = String(item.get('id') ?? '').trim();
		if (id) removedIds.add(id);
	}
	if (removedIds.size === 0) return;
	doc.transact(() => {
		for (let i = checklist.length - 1; i >= 0; i--) {
			const item = checklist.get(i);
			if (!item) continue;
			const id = String(item.get('id') ?? '').trim();
			if (id && removedIds.has(id)) checklist.delete(i, 1);
		}
		for (let i = 0; i < checklist.length; i++) {
			const item = checklist.get(i);
			if (!item) continue;
			const parentId = typeof item.get('parentId') === 'string' ? String(item.get('parentId')).trim() : '';
			if (parentId && removedIds.has(parentId)) item.set('parentId', null);
		}
	});
}

/**
 * Initialize a Y.Doc as a **drawing note**.
 *
 * Canonical drawing docs use the same title/metadata fields as other notes, plus:
 *   - `drawingIds` (Y.Array<string>) – linked drawing note ids for attachments
 *   - the PDF markup engine's maps (`markups`, `blankPages`, `layers`, `bookmarks`, `pageNames`…),
 *     created on first write by markup/markupStore.ts (useDocMarkup). A drawing is markup on blank
 *     pages, the first page implied until a second is added (markup/drawingPages.ts).
 *
 * Until 2026-12 drawings were Excalidraw scenes in `elements` and `assets`; the drawing editor
 * empties those the first time it opens an old drawing.
 */
export function initDrawingNoteDoc(doc: Y.Doc, title: string): void {
	const now = Date.now();
	const nowIso = new Date(now).toISOString();
	doc.transact(() => {
		const yTitle = doc.getText('title');
		yTitle.delete(0, yTitle.length);
		yTitle.insert(0, title);

		const drawingIds = doc.getArray<string>('drawingIds');
		if (drawingIds.length > 0) {
			drawingIds.delete(0, drawingIds.length);
		}

		const metadata = doc.getMap<any>('metadata');
		metadata.set('type', 'drawing');
		metadata.set('createdAt', now);
		metadata.set('updatedAt', now);
		metadata.set('trashed', false);
		metadata.set('trashedAt', null);
		metadata.set('archived', false);
		metadata.set('archivedAt', null);
		metadata.set('colorToken', null);
		metadata.set(NOTE_BANNER_METADATA_FIELD, null);
		metadata.set('drawingBackgroundColor', DEFAULT_DRAWING_BACKGROUND);
		metadata.set('collectionId', null);
		metadata.set('labelIds', []);
		metadata.set('reminderAt', null);
		metadata.set('isPinned', false);
		metadata.set('lastAccessedAt', nowIso);
		setNotePreviewLinksOnDoc(doc, []);
	});
}

// ────────────────────────────────────────────────────────────────────────────
// Snapshot reader  (Y.Doc → plain Note)
// ────────────────────────────────────────────────────────────────────────────

/**
 * Read a serializable Note snapshot from a live Y.Doc.
 *
 * Returns a plain-data object suitable for JSON serialization, logging,
 * or future persistence to a relational store. The result is a point-in-time
 * snapshot – it does not update reactively.
 *
 * @param doc - The Yjs document to read from.
 * @param id  - The note's external identifier (not stored inside the doc itself).
 */
/**
 * Everything about a note except its body. The grid asks this of every note in the workspace whenever
 * anything changes, and turning each body into text to then throw it away was most of the cost.
 */
export function readNoteFacts(doc: Y.Doc, id: string): Note {
	const metadata = doc.getMap<any>('metadata');
	const rawType = String(metadata.get('type') ?? 'text');
	const type: NoteType = rawType === 'checklist'
		? 'checklist'
		: rawType === 'drawing'
			? 'drawing'
			: 'text';

	const title = doc.getText('title').toString();
	const createdAt = Number(metadata.get('createdAt') ?? 0);
	/* Fall back to createdAt if updatedAt is not yet populated (legacy notes). */
	const updatedAt = Number(metadata.get('updatedAt') ?? createdAt);

	/* Trash state — default to not-trashed for legacy notes that pre-date this field. */
	const trashed = Boolean(metadata.get('trashed'));
	const rawTrashedAt = metadata.get('trashedAt');
	const trashedAt = typeof rawTrashedAt === 'string' ? rawTrashedAt : null;
	const archived = Boolean(metadata.get('archived'));
	const rawArchivedAt = metadata.get('archivedAt');
	const archivedAt = typeof rawArchivedAt === 'string' ? rawArchivedAt : null;
	const rawColorToken = metadata.get('colorToken');
	const colorToken = typeof rawColorToken === 'string' ? (rawColorToken as NoteColorToken) : null;
	const bannerFile = readSharedNoteBannerFile(metadata);
	const hasExplicitSharedBannerPreference = hasSharedNoteBannerPreference(metadata);
	const drawingBackgroundColor = readDrawingBackgroundColorFromMetadata(metadata);
	const collectionId = normalizeOptionalId(metadata.get('collectionId'));
	const labelIds = normalizeLabelIds(metadata.get('labelIds'));
	const drawingIds = normalizeDrawingIds(doc.getArray<string>('drawingIds').toArray());
	const reminderAt = normalizeIsoString(metadata.get('reminderAt'));
	const isPinned = Boolean(metadata.get('isPinned'));
	const fallbackAccessedAt = Number.isFinite(createdAt) && createdAt > 0 ? new Date(createdAt).toISOString() : new Date(updatedAt || Date.now()).toISOString();
	const lastAccessedAt = normalizeIsoString(metadata.get('lastAccessedAt')) ?? fallbackAccessedAt;

	return {
		id,
		type,
		title,
		createdAt,
		updatedAt,
		trashed,
		archived,
		archivedAt,
		trashedAt,
		colorToken,
		bannerFile,
		hasSharedBannerPreference: hasExplicitSharedBannerPreference,
		drawingBackgroundColor,
		collectionId,
		labelIds,
		drawingIds,
		reminderAt,
		isPinned,
		lastAccessedAt,
	};
}

export function readNoteFromDoc(doc: Y.Doc, id: string): Note {
	const base = readNoteFacts(doc, id);
	const { type } = base;

	if (type === 'text') {
		const content = doc.getText('content').toString();
		const richPreview = getTextNoteRichPreviewJson(doc);
		base.content = content.length > 0
			? content
			: richPreview
				? getPlainTextFromRichJson(richPreview, 'full')
				: '';
	} else if (type === 'checklist') {
		const yChecklist = doc.getArray<Y.Map<any>>('checklist');
		base.items = yChecklist
			.toArray()
			.map((m) => ({
				id: String(m.get('id') ?? ''),
				text: (() => {
					const plainText = String(m.get('text') ?? '');
					const richPreview = getChecklistItemRichPreviewJson(m);
					return plainText.length > 0
						? plainText
						: richPreview
							? getPlainTextFromRichJson(richPreview, 'minimal')
							: '';
				})(),
				completed: Boolean(m.get('completed')),
				parentId:
					typeof m.get('parentId') === 'string' && String(m.get('parentId')).trim().length > 0
						? String(m.get('parentId')).trim()
						: null,
				countValue: normalizeChecklistCountValue(m.get('countValue')),
				completedAt: Number.isFinite(Number(m.get('completedAt'))) ? Number(m.get('completedAt')) : null,
			}))
			.filter((item) => item.id.length > 0);
	}

	return base;
}

// ────────────────────────────────────────────────────────────────────────────
// Mutation helpers
// ────────────────────────────────────────────────────────────────────────────

/**
 * Stamp the current epoch-ms time into a note doc's `metadata.updatedAt`.
 *
 * Intended to be called automatically by DocumentManager's afterTransaction
 * listener. Can also be invoked manually for explicit timestamp control.
 *
 * @param doc    - The Yjs document to update.
 * @param origin - Optional transaction origin to prevent observer echo loops.
 *                 When provided, Yjs tags the transaction so other observers
 *                 can distinguish timestamp writes from user edits.
 */
export function touchUpdatedAt(doc: Y.Doc, origin?: symbol): void {
	const metadata = doc.getMap<any>('metadata');
	const run = (): void => {
		metadata.set('updatedAt', Date.now());
	};
	if (origin) {
		doc.transact(run, origin);
	} else {
		doc.transact(run);
	}
}

/**
 * Toggle the soft-delete ("trash") state of a note.
 *
 * When `trashed` is true (or omitted), the note is marked as trashed with
 * the current epoch-ms timestamp. When false, the note is restored (un-trashed)
 * and `trashedAt` is cleared to null.
 *
 * The trash state lives inside the note's Yjs `metadata` map so it is
 * automatically replicated across all connected tabs/clients via CRDT sync
 * and persisted through the normal Yjs→Postgres pipeline. No separate
 * server RPC is needed to toggle trash — the change propagates like any
 * other Yjs mutation.
 *
 * @param doc     - The Yjs document whose trash state to toggle.
 * @param trashed - Whether the note should be trashed (default: true).
 * @param origin  - Optional transaction origin for observer filtering.
 */
export function setNoteTrashed(
	doc: Y.Doc,
	trashed = true,
	origin?: symbol,
	/**
	 * Who did it. Written in the SAME transaction as the flag, which is the whole point: another
	 * device reading `trashed = true` can read who caused it from the same update, instead of
	 * waiting ~10s for a separate event and guessing whether it referred to this note.
	 *
	 * Optional so existing callers keep working; they simply record nothing, which reads back as
	 * "unknown" and falls through to the old attribution path.
	 */
	actorUserId?: string | null
): void {
	const metadata = doc.getMap<any>('metadata');
	const run = (): void => {
		metadata.set('trashed', trashed);
		metadata.set('trashedAt', trashed ? new Date().toISOString() : null);
		if (trashed) {
			metadata.set('archived', false);
			metadata.set('archivedAt', null);
		}
		// Inside this transaction on purpose: a receiving client must never see `trashed` flip in
		// one update and learn who did it in another, or it is back to guessing in between.
		writeNoteTrashedBy(metadata, trashed, actorUserId);
		/* Also bump updatedAt so the change is visible in timestamps. */
		metadata.set('updatedAt', Date.now());
	};
	if (origin) {
		doc.transact(run, origin);
	} else {
		doc.transact(run);
	}
}

/**
 * Read only the trash-related fields from a live Y.Doc without building
 * a full Note snapshot. Useful for lightweight checks (e.g. filtering
 * the note grid) without the overhead of readNoteFromDoc.
 *
 * @param doc - The Yjs document to inspect.
 * @returns Object with `trashed` boolean and `trashedAt` epoch-ms or null.
 */
export function readTrashState(doc: Y.Doc): { trashed: boolean; trashedAt: string | null } {
	const metadata = doc.getMap<any>('metadata');
	const trashed = Boolean(metadata.get('trashed'));
	const rawTrashedAt = metadata.get('trashedAt');
	const trashedAt = typeof rawTrashedAt === 'string' ? rawTrashedAt : null;
	return { trashed, trashedAt };
}

export function setNoteArchived(doc: Y.Doc, archived = true, origin?: symbol): void {
	const metadata = doc.getMap<any>('metadata');
	const run = (): void => {
		metadata.set('archived', archived);
		metadata.set('archivedAt', archived ? new Date().toISOString() : null);
		if (archived) {
			metadata.set('trashed', false);
			metadata.set('trashedAt', null);
		}
		metadata.set('updatedAt', Date.now());
	};
	if (origin) {
		doc.transact(run, origin);
	} else {
		doc.transact(run);
	}
}

export function readArchiveState(doc: Y.Doc): { archived: boolean; archivedAt: string | null } {
	const metadata = doc.getMap<any>('metadata');
	const archived = Boolean(metadata.get('archived'));
	const rawArchivedAt = metadata.get('archivedAt');
	const archivedAt = typeof rawArchivedAt === 'string' ? rawArchivedAt : null;
	return { archived, archivedAt };
}

export function readCollectionState(doc: Y.Doc): { collectionId: string | null } {
	const metadata = doc.getMap<any>('metadata');
	return { collectionId: normalizeOptionalId(metadata.get('collectionId')) };
}

export function setNoteCollection(doc: Y.Doc, collectionId: string | null, origin?: symbol): void {
	const metadata = doc.getMap<any>('metadata');
	const normalizedCollectionId = normalizeOptionalId(collectionId);
	const run = (): void => {
		metadata.set('collectionId', normalizedCollectionId);
		metadata.set('updatedAt', Date.now());
	};
	if (origin) {
		doc.transact(run, origin);
	} else {
		doc.transact(run);
	}
}

export function readLabelState(doc: Y.Doc): { labelIds: string[] } {
	const metadata = doc.getMap<any>('metadata');
	return { labelIds: normalizeLabelIds(metadata.get('labelIds')) };
}

export function readDrawingLinkState(doc: Y.Doc): { drawingIds: string[] } {
	return { drawingIds: normalizeDrawingIds(doc.getArray<string>('drawingIds').toArray()) };
}

export function readDrawingBackgroundState(doc: Y.Doc): { drawingBackgroundColor: string } {
	const metadata = doc.getMap<any>('metadata');
	return { drawingBackgroundColor: readDrawingBackgroundColorFromMetadata(metadata) };
}

export function readNoteBannerState(doc: Y.Doc): { bannerFile: string | null; hasSharedBannerPreference: boolean } {
	const metadata = doc.getMap<any>('metadata');
	return {
		bannerFile: readSharedNoteBannerFile(metadata),
		hasSharedBannerPreference: hasSharedNoteBannerPreference(metadata),
	};
}

export function setNoteDrawingIds(doc: Y.Doc, drawingIds: readonly string[], origin?: symbol): void {
	const normalizedDrawingIds = normalizeDrawingIds(drawingIds);
	const drawingIdArray = doc.getArray<string>('drawingIds');
	const run = (): void => {
		if (drawingIdArray.length > 0) {
			drawingIdArray.delete(0, drawingIdArray.length);
		}
		if (normalizedDrawingIds.length > 0) {
			drawingIdArray.insert(0, normalizedDrawingIds.slice());
		}
		doc.getMap<any>('metadata').set('updatedAt', Date.now());
	};
	if (origin) {
		doc.transact(run, origin);
	} else {
		doc.transact(run);
	}
}

export function addNoteDrawingId(doc: Y.Doc, drawingId: string, origin?: symbol): void {
	const current = readDrawingLinkState(doc).drawingIds;
	setNoteDrawingIds(doc, [...current, drawingId], origin);
}

export function removeNoteDrawingId(doc: Y.Doc, drawingId: string, origin?: symbol): void {
	const normalizedDrawingId = normalizeOptionalId(drawingId);
	if (!normalizedDrawingId) return;
	const current = readDrawingLinkState(doc).drawingIds;
	setNoteDrawingIds(doc, current.filter((entry) => entry !== normalizedDrawingId), origin);
}

export function setDrawingBackgroundColor(doc: Y.Doc, color: string, origin?: symbol): void {
	const metadata = doc.getMap<any>('metadata');
	const normalizedColor = readDrawingBackgroundColorFromMetadata({
		get: () => color,
	});
	const run = (): void => {
		metadata.set('drawingBackgroundColor', normalizedColor);
		metadata.set('updatedAt', Date.now());
	};
	if (origin) {
		doc.transact(run, origin);
	} else {
		doc.transact(run);
	}
}

export function setNoteBannerFile(doc: Y.Doc, fileName: string | null, origin?: symbol): void {
	const metadata = doc.getMap<any>('metadata');
	const normalizedFileName = normalizeNoteBannerFile(fileName);
	const run = (): void => {
		metadata.set(NOTE_BANNER_METADATA_FIELD, normalizedFileName);
		metadata.set('updatedAt', Date.now());
	};
	if (origin) {
		doc.transact(run, origin);
	} else {
		doc.transact(run);
	}
}

export function setNoteLabelIds(doc: Y.Doc, labelIds: readonly string[], origin?: symbol): void {
	const metadata = doc.getMap<any>('metadata');
	const normalizedLabelIds = normalizeLabelIds(labelIds);
	const run = (): void => {
		metadata.set('labelIds', normalizedLabelIds);
		metadata.set('updatedAt', Date.now());
	};
	if (origin) {
		doc.transact(run, origin);
	} else {
		doc.transact(run);
	}
}

export function toggleNoteLabelId(doc: Y.Doc, labelId: string, origin?: symbol): void {
	const normalizedLabelId = normalizeOptionalId(labelId);
	if (!normalizedLabelId) return;
	const current = readLabelState(doc).labelIds;
	const next = current.includes(normalizedLabelId)
		? current.filter((entry) => entry !== normalizedLabelId)
		: [...current, normalizedLabelId];
	setNoteLabelIds(doc, next, origin);
}

export function readReminderState(doc: Y.Doc): { reminderAt: string | null } {
	const metadata = doc.getMap<any>('metadata');
	return { reminderAt: normalizeIsoString(metadata.get('reminderAt')) };
}

export function readPinState(doc: Y.Doc): { isPinned: boolean } {
	const metadata = doc.getMap<any>('metadata');
	return { isPinned: Boolean(metadata.get('isPinned')) };
}

export function setNoteReminder(doc: Y.Doc, reminderAt: string | null, origin?: symbol): void {
	const metadata = doc.getMap<any>('metadata');
	const normalizedReminderAt = normalizeIsoString(reminderAt);
	const run = (): void => {
		metadata.set('reminderAt', normalizedReminderAt);
		metadata.set('updatedAt', Date.now());
	};
	if (origin) {
		doc.transact(run, origin);
	} else {
		doc.transact(run);
	}
}

export function setNotePinned(doc: Y.Doc, isPinned: boolean, origin?: symbol): void {
	const metadata = doc.getMap<any>('metadata');
	const run = (): void => {
		metadata.set('isPinned', Boolean(isPinned));
		metadata.set('updatedAt', Date.now());
	};
	if (origin) {
		doc.transact(run, origin);
	} else {
		doc.transact(run);
	}
}

/**
 * A note that has never been opened has no lastAccessedAt, and this used to answer "right now"
 * for it — a different string on every single call.
 *
 * That made it poison for anything that has to be a stable read, and it is exactly that: it
 * feeds readNoteMetadataState, which is the getSnapshot of a useSyncExternalStore in App.tsx.
 * React calls getSnapshot, compares it to the last one, sees a newer clock reading, re-renders,
 * calls getSnapshot again... until it gives up with "Maximum update depth exceeded" and unmounts
 * the whole tree to a blank screen. It only bit when a doc was genuinely empty (a shared note
 * opened the instant it was accepted, before its content had synced) AND renders were slow
 * enough for the millisecond to tick between two consecutive calls — which is why it reproduced
 * on accounts with a full note grid and never on a fresh one.
 *
 * Falling back to the creation time keeps the meaning ("as far as we know, never opened since
 * it was made") and is stable for the same doc. Empty string when there is nothing to go on at
 * all, rather than inventing a value that changes as you look at it.
 */
export function readLastAccessedAt(doc: Y.Doc): string {
	const metadata = doc.getMap<any>('metadata');
	const stored = normalizeIsoString(metadata.get('lastAccessedAt'));
	if (stored) return stored;
	const createdAt = Number(metadata.get('createdAt'));
	if (Number.isFinite(createdAt) && createdAt > 0) return new Date(createdAt).toISOString();
	const updatedAt = Number(metadata.get('updatedAt'));
	if (Number.isFinite(updatedAt) && updatedAt > 0) return new Date(updatedAt).toISOString();
	return '';
}

export function touchLastAccessedAt(doc: Y.Doc, origin?: symbol): void {
	const metadata = doc.getMap<any>('metadata');
	const run = (): void => {
		metadata.set('lastAccessedAt', new Date().toISOString());
	};
	if (origin) {
		doc.transact(run, origin);
	} else {
		doc.transact(run);
	}
}

// Draft-gate flag. Set immediately after a new note doc is initialised so the
// server's _syncEntityReferences skips mention/activity emission until the user
// actually saves. Cleared just before createNote() so the server processes all
// @mentions added during the draft session in a single pass. Discarded notes
// are permanently deleted, so the flag is never cleared for them.
export function setNoteDocPendingNew(doc: Y.Doc): void {
	doc.getMap<any>('metadata').set('pendingNew', true);
}

export function clearNoteDocPendingNew(doc: Y.Doc): void {
	doc.getMap<any>('metadata').delete('pendingNew');
}
