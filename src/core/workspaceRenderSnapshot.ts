import type { JSONContent } from '@tiptap/core';
import * as Y from 'yjs';
import { normalizeChecklistCountValue } from './checklistCounts';
import { getNoteBannerWarmCacheEntry } from './noteBannerWarmCache';
import { readNoteFromDoc } from './noteModel';
import { isArchivedHere } from './noteArchive';
import { resolveUserNotePinned } from './notePinPreferences';
import { getUserNoteColorToken, hasUserNoteColorPref } from './noteColorPreferences';
import { readEffectiveNoteColorToken } from './noteColors';
import { extractNoteLinksFromDoc, setNotePreviewLinksOnDoc, type ExtractedNoteLink } from './noteLinks';
import type { NoteLinkRecord } from './noteLinkApi';
import {
	CHECKLIST_ITEM_RICH_FIELD,
	getChecklistItemRichPreviewJson,
	getTextNoteRichPreviewJson,
	replaceRichFragmentFromJson,
	TEXT_NOTE_RICH_FIELD,
} from './richText';
import type { ViewMode } from './viewMode';

export type WorkspaceRenderSnapshotChecklistItem = {
	id: string;
	text: string;
	completed: boolean;
	completedAt: number | null;
	parentId: string | null;
	countValue: number | null;
	richContent: JSONContent | null;
};

export type WorkspaceRenderSnapshotAttachmentCounts = {
	images: number;
	links: number;
	drawings: number;
	documents: number;
};

export type WorkspaceRenderSnapshotPreviewCard = {
	normalizedUrl: string;
	originalUrl: string;
	hostname: string;
	rootDomain: string;
	siteName: string | null;
	title: string | null;
	description: string | null;
	mainContent: string | null;
	imageUrl: string | null;
	imageUrls: string[];
	sortOrder: number;
	status: 'PENDING' | 'READY' | 'FAILED';
};

export type WorkspaceRenderSnapshotNote = {
	id: string;
	type: 'text' | 'checklist' | 'drawing';
	title: string;
	content: string;
	richContent: JSONContent | null;
	checklistItems: WorkspaceRenderSnapshotChecklistItem[];
	createdAt: number;
	updatedAt: number;
	collectionId: string | null;
	labelIds: string[];
	// The real underlying Yjs room name for a shared note (its aliasId's docId
	// only resolves via the live placements fetch. Persisted so a shared note's attachment
	// chip has something to render against before that fetch lands on the next
	// load, instead of not rendering at all (it's gated on docId being present).
	// null for an owned note — its id resolves to a docId directly, no fallback needed.
	docId: string | null;
	reminderAt: string | null;
	isPinned: boolean;
	lastAccessedAt: string;
	drawingIds: string[];
	trashed: boolean;
	archived: boolean;
	colorToken: string | null;
	bannerFile: string | null;
	hasSharedBannerPreference: boolean;
	collaboratorCount: number;
	attachmentCounts: WorkspaceRenderSnapshotAttachmentCounts;
	previewLinks: ExtractedNoteLink[];
	previewCards: WorkspaceRenderSnapshotPreviewCard[];
};

function sanitizePreviewCards(value: unknown): WorkspaceRenderSnapshotPreviewCard[] {
	if (!Array.isArray(value)) return [];
	return value
		.map((card, index) => ({
			normalizedUrl: asString((card as { normalizedUrl?: unknown }).normalizedUrl),
			originalUrl: asString((card as { originalUrl?: unknown }).originalUrl),
			hostname: asString((card as { hostname?: unknown }).hostname),
			rootDomain: asString((card as { rootDomain?: unknown }).rootDomain),
			siteName: asStringOrNull((card as { siteName?: unknown }).siteName),
			title: asStringOrNull((card as { title?: unknown }).title),
			description: asStringOrNull((card as { description?: unknown }).description),
			mainContent: asStringOrNull((card as { mainContent?: unknown }).mainContent),
			imageUrl: asStringOrNull((card as { imageUrl?: unknown }).imageUrl),
			imageUrls: Array.isArray((card as { imageUrls?: unknown }).imageUrls)
				? ((card as { imageUrls?: unknown[] }).imageUrls ?? []).map((imageUrl) => asString(imageUrl)).filter(Boolean)
				: [],
			sortOrder: Math.max(0, Math.floor(asNumber((card as { sortOrder?: unknown }).sortOrder, index))),
			status: (card as { status?: unknown }).status === 'FAILED'
				? 'FAILED'
				: (card as { status?: unknown }).status === 'READY'
					? 'READY'
					: 'PENDING',
		}))
		.filter((card) => card.normalizedUrl.length > 0 && card.originalUrl.length > 0);
}

export function toWorkspaceRenderSnapshotPreviewCards(links: readonly NoteLinkRecord[]): WorkspaceRenderSnapshotPreviewCard[] {
	return links.map((link, index) => ({
		normalizedUrl: link.normalizedUrl,
		originalUrl: link.originalUrl,
		hostname: link.hostname,
		rootDomain: link.rootDomain,
		siteName: link.siteName ?? null,
		title: link.title ?? null,
		description: link.description ?? null,
		mainContent: link.mainContent ?? null,
		imageUrl: link.imageUrl ?? null,
		imageUrls: Array.isArray(link.imageUrls) ? link.imageUrls.filter(Boolean) : [],
		sortOrder: Math.max(0, Math.floor(Number(link.sortOrder ?? index) || index)),
		status: link.status === 'FAILED' ? 'FAILED' : link.status === 'READY' ? 'READY' : 'PENDING',
	}));
}

export type WorkspaceRenderSnapshot = {
	v: 1;
	workspaceId: string;
	orderedIds: string[];
	notes: WorkspaceRenderSnapshotNote[];
	/**
	 * Archived and trashed notes that aren't in `notes`. Knowing that much is enough to keep them
	 * off the grid while their documents load, and it costs an id instead of a whole note.
	 */
	archivedIds: string[];
	trashedIds: string[];
	scrollByView: Partial<Record<ViewMode, number>>;
	savedAt: string;
};

/**
 * localStorage holds about five million characters for the whole app, and a workspace of 1,343 notes
 * made a snapshot of 3.4 million. Past the limit every write fails without a word, including the
 * list of notes with edits the server hasn't seen. A million is around 400 notes, a good many
 * screens more than anybody looks at before the real documents have loaded.
 */
const MAX_NOTE_CHARS = 1_000_000;

/**
 * Notes in the order the grid draws them, until the budget runs out. Pinned ones first, the ones it
 * hides last.
 *
 * Pinned first because the grid draws them at the top, but the order it's handed is the stored one,
 * which ignores pins, and new notes go in at the front of that. A Keep import put a thousand-odd
 * notes ahead of two old pinned ones, so they fell past the budget, and every cold start drew the
 * grid without them and then popped them in above everything once their documents loaded (his
 * report, 2026-12-21). `isPinned` here is already the user's own pin, not the shared note's.
 */
export function fitNotesToBudget(
	notes: readonly WorkspaceRenderSnapshotNote[],
	maxChars = MAX_NOTE_CHARS
): Pick<WorkspaceRenderSnapshot, 'notes' | 'archivedIds' | 'trashedIds'> {
	const isHidden = (note: WorkspaceRenderSnapshotNote): boolean => isArchivedHere(note.id, note.archived) || note.trashed;
	const kept: WorkspaceRenderSnapshotNote[] = [];
	const archivedIds: string[] = [];
	const trashedIds: string[] = [];
	let chars = 0;
	const shown = notes.filter((entry) => !isHidden(entry));
	for (const note of [...shown.filter((entry) => entry.isPinned), ...shown.filter((entry) => !entry.isPinned), ...notes.filter(isHidden)]) {
		if (chars < maxChars) chars += JSON.stringify(note).length;
		if (chars < maxChars) kept.push(note);
		else if (note.trashed) trashedIds.push(note.id);
		else if (isArchivedHere(note.id, note.archived)) archivedIds.push(note.id);
	}
	return { notes: kept, archivedIds, trashedIds };
}

const VERSION = 1;
const KEY_PREFIX = 'freemannotes.workspaceRenderSnapshot.v1.';

function getSnapshotKey(workspaceId: string): string {
	return `${KEY_PREFIX}${workspaceId}`;
}

function asString(value: unknown, fallback = ''): string {
	return typeof value === 'string' ? value : fallback;
}

function asStringOrNull(value: unknown): string | null {
	return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function asNumber(value: unknown, fallback = 0): number {
	const next = Number(value);
	return Number.isFinite(next) ? next : fallback;
}

const asIds = (value: unknown): string[] => (Array.isArray(value) ? value.map((id) => asString(id)).filter(Boolean) : []);

function sanitizeJsonContent(value: unknown): JSONContent | null {
	if (!value || typeof value !== 'object') return null;
	return value as JSONContent;
}

function sanitizeChecklistItems(value: unknown): WorkspaceRenderSnapshotChecklistItem[] {
	if (!Array.isArray(value)) return [];
	return value
		.map((item) => ({
			id: asString((item as { id?: unknown }).id),
			text: asString((item as { text?: unknown }).text),
			completed: Boolean((item as { completed?: unknown }).completed),
			completedAt: Number.isFinite(asNumber((item as { completedAt?: unknown }).completedAt, Number.NaN))
				? asNumber((item as { completedAt?: unknown }).completedAt)
				: null,
			parentId: asStringOrNull((item as { parentId?: unknown }).parentId),
			countValue: normalizeChecklistCountValue((item as { countValue?: unknown }).countValue),
			richContent: sanitizeJsonContent((item as { richContent?: unknown }).richContent),
		}))
		.filter((item) => item.id.length > 0);
}

function sanitizeNotes(value: unknown): WorkspaceRenderSnapshotNote[] {
	if (!Array.isArray(value)) return [];
	return value
		.map((note) => ({
			id: asString((note as { id?: unknown }).id),
			type: (note as { type?: unknown }).type === 'checklist'
				? 'checklist'
				: (note as { type?: unknown }).type === 'drawing'
					? 'drawing'
					: 'text',
			title: asString((note as { title?: unknown }).title),
			content: asString((note as { content?: unknown }).content),
			richContent: sanitizeJsonContent((note as { richContent?: unknown }).richContent),
			checklistItems: sanitizeChecklistItems((note as { checklistItems?: unknown }).checklistItems),
			createdAt: asNumber((note as { createdAt?: unknown }).createdAt),
			updatedAt: asNumber((note as { updatedAt?: unknown }).updatedAt),
			collectionId: asStringOrNull((note as { collectionId?: unknown }).collectionId),
			labelIds: Array.isArray((note as { labelIds?: unknown }).labelIds)
				? ((note as { labelIds?: unknown[] }).labelIds ?? []).map((labelId) => asString(labelId)).filter(Boolean)
				: [],
			docId: asStringOrNull((note as { docId?: unknown }).docId),
			reminderAt: asStringOrNull((note as { reminderAt?: unknown }).reminderAt),
			isPinned: Boolean((note as { isPinned?: unknown }).isPinned),
			lastAccessedAt: asString((note as { lastAccessedAt?: unknown }).lastAccessedAt, new Date(0).toISOString()),
			drawingIds: Array.isArray((note as { drawingIds?: unknown }).drawingIds)
				? ((note as { drawingIds?: unknown[] }).drawingIds ?? []).map((drawingId) => asString(drawingId)).filter(Boolean)
				: [],
			trashed: Boolean((note as { trashed?: unknown }).trashed),
			archived: Boolean((note as { archived?: unknown }).archived),
			colorToken: asStringOrNull((note as { colorToken?: unknown }).colorToken),
			bannerFile: asStringOrNull((note as { bannerFile?: unknown }).bannerFile),
			hasSharedBannerPreference: Boolean((note as { hasSharedBannerPreference?: unknown }).hasSharedBannerPreference),
			collaboratorCount: Math.max(0, Math.floor(asNumber((note as { collaboratorCount?: unknown }).collaboratorCount))),
			attachmentCounts: {
				images: Math.max(0, Math.floor(asNumber((note as { attachmentCounts?: { images?: unknown } }).attachmentCounts?.images))),
				links: Math.max(0, Math.floor(asNumber((note as { attachmentCounts?: { links?: unknown } }).attachmentCounts?.links))),
				drawings: Math.max(0, Math.floor(asNumber((note as { attachmentCounts?: { drawings?: unknown } }).attachmentCounts?.drawings))),
				// Snapshots saved before documents existed have no count; asNumber turns that into 0.
				documents: Math.max(0, Math.floor(asNumber((note as { attachmentCounts?: { documents?: unknown } }).attachmentCounts?.documents))),
			},
			previewLinks: Array.isArray((note as { previewLinks?: unknown }).previewLinks)
				? ((note as { previewLinks?: unknown[] }).previewLinks ?? [])
					.map((link, index) => ({
						url: asString((link as { url?: unknown }).url),
						normalizedUrl: asString((link as { normalizedUrl?: unknown }).normalizedUrl),
						hostname: asString((link as { hostname?: unknown }).hostname),
						rootDomain: asString((link as { rootDomain?: unknown }).rootDomain),
						sortOrder: Math.max(0, Math.floor(asNumber((link as { sortOrder?: unknown }).sortOrder, index))),
					}))
					.filter((link) => link.url.length > 0 && link.normalizedUrl.length > 0)
				: [],
			previewCards: sanitizePreviewCards((note as { previewCards?: unknown }).previewCards),
		}))
		.filter((note) => note.id.length > 0);
}

function sanitizeScrollByView(value: unknown): Partial<Record<ViewMode, number>> {
	if (!value || typeof value !== 'object') return {};
	const next: Partial<Record<ViewMode, number>> = {};
	for (const viewMode of ['card', 'list', 'strip', 'bubble'] as const satisfies readonly ViewMode[]) {
		const scrollY = asNumber((value as Record<string, unknown>)[viewMode], Number.NaN);
		if (Number.isFinite(scrollY) && scrollY >= 0) {
			next[viewMode] = Math.round(scrollY);
		}
	}
	return next;
}

export function hasWorkspaceRenderSnapshot(workspaceId: string | null | undefined): boolean {
	return readWorkspaceRenderSnapshot(workspaceId) !== null;
}

export function readWorkspaceRenderSnapshot(workspaceId: string | null | undefined): WorkspaceRenderSnapshot | null {
	if (typeof window === 'undefined' || !workspaceId) return null;
	try {
		const raw = window.localStorage.getItem(getSnapshotKey(workspaceId));
		if (!raw) return null;
		const parsed = JSON.parse(raw) as Partial<WorkspaceRenderSnapshot> | null;
		if (!parsed || parsed.v !== VERSION) return null;
		return {
			v: 1,
			workspaceId: asString(parsed.workspaceId),
			orderedIds: Array.isArray(parsed.orderedIds)
				? parsed.orderedIds.map((noteId) => asString(noteId)).filter(Boolean)
				: [],
			notes: sanitizeNotes(parsed.notes),
			archivedIds: asIds(parsed.archivedIds),
			trashedIds: asIds(parsed.trashedIds),
			scrollByView: sanitizeScrollByView(parsed.scrollByView),
			savedAt: asString(parsed.savedAt, new Date(0).toISOString()),
		};
	} catch {
		return null;
	}
}

export function writeWorkspaceRenderSnapshot(args: {
	workspaceId: string;
	orderedIds: readonly string[];
	notes: readonly WorkspaceRenderSnapshotNote[];
	/** Already known to be hidden, from an earlier snapshot. */
	archivedIds?: readonly string[];
	trashedIds?: readonly string[];
	scrollByView?: Partial<Record<ViewMode, number>>;
}): void {
	if (typeof window === 'undefined' || !args.workspaceId) return;
	try {
		const previous = readWorkspaceRenderSnapshot(args.workspaceId);
		const fitted = fitNotesToBudget(args.notes);
		const payload: WorkspaceRenderSnapshot = {
			v: 1,
			workspaceId: args.workspaceId,
			orderedIds: args.orderedIds.map((noteId) => asString(noteId)).filter(Boolean),
			notes: sanitizeNotes(fitted.notes),
			archivedIds: [...new Set([...(args.archivedIds ?? []), ...fitted.archivedIds])],
			trashedIds: [...new Set([...(args.trashedIds ?? []), ...fitted.trashedIds])],
			scrollByView: {
				...(previous?.scrollByView ?? {}),
				...(args.scrollByView ?? {}),
			},
			savedAt: new Date().toISOString(),
		};
		window.localStorage.setItem(getSnapshotKey(args.workspaceId), JSON.stringify(payload));
	} catch {
		// Best effort only.
	}
}

export function writeWorkspaceRenderSnapshotScroll(workspaceId: string, viewMode: ViewMode, scrollY: number): void {
	if (typeof window === 'undefined' || !workspaceId) return;
	try {
		const previous = readWorkspaceRenderSnapshot(workspaceId);
		if (!previous) return;
		writeWorkspaceRenderSnapshot({
			workspaceId,
			orderedIds: previous.orderedIds,
			notes: previous.notes,
			archivedIds: previous.archivedIds,
			trashedIds: previous.trashedIds,
			scrollByView: {
				...previous.scrollByView,
				[viewMode]: Math.max(0, Math.round(scrollY)),
			},
		});
	} catch {
		// Best effort only.
	}
}

export function readWorkspaceRenderSnapshotScroll(workspaceId: string | null | undefined, viewMode: ViewMode): number | null {
	const snapshot = readWorkspaceRenderSnapshot(workspaceId);
	const scrollY = snapshot?.scrollByView?.[viewMode];
	return typeof scrollY === 'number' && Number.isFinite(scrollY) ? scrollY : null;
}

export function clearWorkspaceRenderSnapshot(workspaceId: string): void {
	if (typeof window === 'undefined' || !workspaceId) return;
	try {
		window.localStorage.removeItem(getSnapshotKey(workspaceId));
	} catch {
		// Ignore storage failures.
	}
}

export function buildWorkspaceRenderSnapshotNote(args: {
	noteId: string;
	doc: Y.Doc;
	docId?: string | null;
	userId?: string | null;
	reminderAt: string | null;
	collaboratorCount?: number;
	attachmentCounts?: Partial<WorkspaceRenderSnapshotAttachmentCounts>;
	previewCards?: readonly WorkspaceRenderSnapshotPreviewCard[];
	// A shared note's collectionId/labelIds live on the server-side placement row,
	// not this note's own Yjs metadata (see CLAUDE.md's Shared Note Placement
	// Reconciliation section) — note.collectionId/labelIds below is always empty
	// for a note shared with you. Pass the placement's values here so the
	// persisted snapshot caches the real ones instead of permanently caching
	// empty, which otherwise defeats the snapshot's whole purpose for shared
	// notes: their collection/label chips would flash empty on every refresh,
	// forever, not just until the fetch resolves. `undefined` (the default)
	// means "not a shared note, use this note's own metadata" — preserves
	// existing behavior for owned notes.
	sharedCollectionId?: string | null;
	sharedLabelIds?: readonly string[] | null;
}): WorkspaceRenderSnapshotNote {
	const note = readNoteFromDoc(args.doc, args.noteId);
	const metadata = args.doc.getMap<any>('metadata');
	// metadata.get('colorToken') is a legacy shared-doc field — its only writer,
	// setNoteColorToken(), has no live callers anywhere in this codebase anymore.
	// Every current color change goes through the per-user noteColorPreferences.ts
	// cache instead, which this snapshot never captured at all, so a persisted
	// snapshot's colorToken was always stale/empty for any note colored through
	// the current UI. Mirror the same "resolve the real effective value, same as
	// render time" pattern already used for isPinned just below via
	// resolveUserNotePinned, so a warm restart shows this device's last-known
	// color preference instead of dead legacy data.
	const colorToken = readEffectiveNoteColorToken(
		metadata,
		getUserNoteColorToken(args.noteId),
		hasUserNoteColorPref(args.noteId)
	);
	const bannerFile = note.bannerFile ?? null;
	const checklistArray = note.type === 'checklist' ? args.doc.getArray<Y.Map<any>>('checklist') : null;
	const previewLinks = extractNoteLinksFromDoc(args.doc);
	return {
		id: args.noteId,
		type: note.type,
		title: note.title,
		content: note.type === 'text' ? String(note.content ?? '') : '',
		richContent: note.type === 'text' ? getTextNoteRichPreviewJson(args.doc) : null,
		checklistItems: checklistArray
			? checklistArray.toArray().map((itemMap) => ({
				id: asString(itemMap.get('id')),
				text: asString(itemMap.get('text')),
				completed: Boolean(itemMap.get('completed')),
				completedAt: Number.isFinite(Number(itemMap.get('completedAt'))) ? Number(itemMap.get('completedAt')) : null,
				parentId: asStringOrNull(itemMap.get('parentId')),
				countValue: normalizeChecklistCountValue(itemMap.get('countValue')),
				richContent: getChecklistItemRichPreviewJson(itemMap),
			})).filter((item) => item.id.length > 0)
			: [],
		createdAt: note.createdAt,
		updatedAt: note.updatedAt,
		collectionId: args.sharedCollectionId !== undefined ? args.sharedCollectionId : note.collectionId,
		labelIds: args.sharedLabelIds !== undefined ? [...(args.sharedLabelIds ?? [])] : [...note.labelIds],
		docId: args.docId ?? null,
		reminderAt: args.reminderAt,
		// Persist user-scoped pin state so warm render snapshots match grid pin tiers.
		isPinned: resolveUserNotePinned({
			docId: args.docId || args.noteId,
			noteId: args.noteId,
			userId: args.userId,
			legacyPinned: note.isPinned,
		}),
		lastAccessedAt: note.lastAccessedAt,
		drawingIds: [...note.drawingIds],
		trashed: note.trashed,
		archived: note.archived,
		colorToken,
		bannerFile,
		hasSharedBannerPreference: note.hasSharedBannerPreference === true,
		collaboratorCount: Math.max(0, Math.floor(Number(args.collaboratorCount ?? 0) || 0)),
		attachmentCounts: {
			images: Math.max(0, Math.floor(Number(args.attachmentCounts?.images ?? 0) || 0)),
			links: Math.max(0, Math.floor(Number(args.attachmentCounts?.links ?? previewLinks.length) || 0)),
			drawings: Math.max(0, Math.floor(Number(args.attachmentCounts?.drawings ?? 0) || 0)),
			documents: Math.max(0, Math.floor(Number(args.attachmentCounts?.documents ?? 0) || 0)),
		},
		previewLinks,
		previewCards: sanitizePreviewCards(args.previewCards ?? []),
	};
}

export function createSnapshotDocFromWorkspaceRenderSnapshot(note: WorkspaceRenderSnapshotNote): Y.Doc {
	const doc = new Y.Doc();
	const metadata = doc.getMap<any>('metadata');
	metadata.set('type', note.type);
	metadata.set('createdAt', note.createdAt);
	metadata.set('updatedAt', note.updatedAt);
	metadata.set('trashed', note.trashed);
	metadata.set('archived', note.archived);
	metadata.set('collectionId', note.collectionId);
	metadata.set('labelIds', [...note.labelIds]);
	metadata.set('reminderAt', note.reminderAt);
	metadata.set('isPinned', note.isPinned);
	metadata.set('lastAccessedAt', note.lastAccessedAt);
	metadata.set('colorToken', note.colorToken);
	// Warm cache takes priority over the render snapshot's (possibly stale) banner
	// data. This ensures first-paint correctness when the user added/removed a
	// banner just before closing the app and the debounced snapshot hadn't saved.
	const warmBannerEntry = getNoteBannerWarmCacheEntry(note.id);
	if (warmBannerEntry !== undefined) {
		// Warm cache present: use it. null → no banner (don't set the key so
		// hasSharedNoteBannerPreference stays false and readEffectiveNoteBannerFile
		// returns null); string → set bannerFile so the banner shows immediately.
		if (warmBannerEntry !== null) {
			metadata.set('bannerFile', warmBannerEntry);
		}
	} else if (note.hasSharedBannerPreference) {
		metadata.set('bannerFile', note.bannerFile ?? null);
	}
	metadata.set('trashedAt', null);
	metadata.set('archivedAt', null);
	// Populate drawingIds so useLinkedDrawingIds returns the correct IDs from the
	// very first render. Without this the snapshot doc returns [] and drawingSlots=0,
	// causing a layout shift + blank-then-appear flash when the live doc loads.
	if (note.drawingIds.length > 0) {
		doc.getArray<string>('drawingIds').push([...note.drawingIds]);
	}

	setNotePreviewLinksOnDoc(doc, note.previewLinks.map((link) => link.url));

	doc.getText('title').insert(0, note.title);
	if (note.type === 'text') {
		doc.getText('content').insert(0, note.content);
		if (note.richContent) {
			replaceRichFragmentFromJson(doc.getXmlFragment(TEXT_NOTE_RICH_FIELD), note.richContent, 'full');
		}
		return doc;
	}

	const checklist = doc.getArray<Y.Map<any>>('checklist');
	for (const item of note.checklistItems) {
		const itemMap = new Y.Map<any>();
		itemMap.set('id', item.id);
		itemMap.set('text', item.text);
		itemMap.set('completed', item.completed);
		itemMap.set('completedAt', item.completedAt);
		itemMap.set('parentId', item.parentId);
		itemMap.set('countValue', item.countValue);
		if (item.richContent) {
			const richFragment = new Y.XmlFragment();
			itemMap.set(CHECKLIST_ITEM_RICH_FIELD, richFragment);
			replaceRichFragmentFromJson(richFragment, item.richContent, 'minimal');
		}
		checklist.push([itemMap]);
	}
	return doc;
}
