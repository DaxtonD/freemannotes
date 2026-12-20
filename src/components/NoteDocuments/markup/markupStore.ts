import React from 'react';
import * as Y from 'yjs';
import { IndexeddbPersistence } from 'y-indexeddb';
import { WebsocketProvider } from 'y-websocket';
import {
	isMarkupUnsynced,
	MARKUP_LOGOUT_EVENT,
	markupDatabaseName,
	rememberMarkupVersion,
	setMarkupUnsynced,
	subscribeMarkupRegistry,
} from '../../../core/markupSync';
import { compareMarkupStack, createMarkupId, isMarkup, isMarkupReply, isPageScale, planCommentRenumbering, type CommentMarkup, type Markup, type MarkupAuthor, type MarkupReply, type PageScale } from './markupTypes';
import { remoteMarkupChanges, type RemoteMarkupChange } from './hiddenLayerNotices';
import { isWire } from './wires';
import { kissingWires } from './wireKiss';
import { routeWires } from './wireRouting';
import { numberWires } from './wireNumbers';
import { BASE_LAYER_ID, layerOf, orderedLayers, sameLayers, stampLayer, withLayer, type MarkupLayerDef } from './markupLayers';
import { isPdfBookmark, MAX_BOOKMARK_NAME_LENGTH, sameBookmarks, sortBookmarks, type PdfBookmark } from './markupBookmarks';
import { isBlankPage, newBlankPageNumber, resizeBlankPageIn, type BlankPage, type BlankPaper, type ResizeBlankPageArgs } from './markupSheets';
import { isSheetOverlay, type SheetOverlay } from './markupOverlays';

// One Yjs doc per document version holds its markup: a map of markup id → plain object, comment
// replies in a map of their own (so two people replying at once both land), and a small "meta" map
// with the comment number counter. Markup stays with the version it was drawn on (D7).
//
// The doc is saved on this device (IndexedDB, same library the notes use) and, once that copy has
// loaded, connected to the server's "markup:<versionId>" room. The server decides who may join and
// who may only read (server/markupRooms.js). Offline, everything keeps working on the device copy
// and merges when the connection comes back; changes made while not synced are flagged in
// core/markupSync.ts so they upload in the background and sign-out can warn about them.

const LOCAL_ORIGIN = Symbol('pdf-markup-local');
// Renumbering duplicate comments after a sync is housekeeping every device does the same way,
// not something to undo.
const RENUMBER_ORIGIN = Symbol('pdf-markup-renumber');
// Closing and reopening the viewer quickly (or React's development double-mount) shouldn't tear
// the doc down and reload it from IndexedDB. Also gives the socket a moment to finish sending.
const RELEASE_DELAY_MS = 1500;
const LAST_COMMENT_NUMBER = 'lastCommentNumber';
const BACKGROUND_SYNC_TIMEOUT_MS = 20_000;
// How long the document list's download menu waits for the server's copy of a version's markup.
const SNAPSHOT_SYNC_TIMEOUT_MS = 6_000;
const MARKUP_ROOM_PREFIX = 'markup:';

/**
 * local: not connecting (no server address yet); connecting: reaching the server or waiting for
 * its copy; synced: up to date with the server; offline: connection lost, retrying; denied: the
 * server refused this room (no access, signed out, or the document was deleted).
 */
export type MarkupSyncState = 'local' | 'connecting' | 'synced' | 'offline' | 'denied';

type MarkupDocHandle = {
	versionId: string;
	doc: Y.Doc;
	items: Y.Map<Markup>;
	replies: Y.Map<MarkupReply>;
	/** Page number (as text) → that page's scale, for measurements. */
	scales: Y.Map<PageScale>;
	/** Page number (as text) → a human label for that page ("Level 2 Electrical"). Lives
	 *  here with the markup rather than on the document row so it syncs live to everyone
	 *  and works offline, and so it's scoped to THIS version — page 12 of revision B is
	 *  rarely page 12 of revision A. */
	pageNames: Y.Map<string>;
	/** Layer id → its name, colour and order (markupLayers.ts). Which layers are hidden or faded is
	 *  personal and never stored here. */
	layers: Y.Map<MarkupLayerDef>;
	/** Bookmark id → a named view to jump back to (markupBookmarks.ts). Shared, and not undoable. */
	bookmarks: Y.Map<PdfBookmark>;
	/** Blank page id -> a page added to this version in its markup (markupSheets.ts). */
	blankPages: Y.Map<BlankPage>;
	/** Overlay id -> another page of this PDF laid over a sheet (markupOverlays.ts). */
	overlays: Y.Map<SheetOverlay>;
	meta: Y.Map<unknown>;
	undo: Y.UndoManager;
	persistence: IndexeddbPersistence | null;
	provider: WebsocketProvider | null;
	websocketUrl: string | null;
	ready: boolean;
	whenReady: Promise<void>;
	refs: number;
	/** How many of the current users can edit: only editors renumber duplicate comments. */
	editors: number;
	releaseTimer: ReturnType<typeof setTimeout> | null;
	syncState: MarkupSyncState;
	listeners: Set<() => void>;
	renumberScheduled: boolean;
	destroyed: boolean;
	/** False for a drawing's markup: the doc is the note's, and DocumentManager closes it, not us. */
	ownsDoc: boolean;
};

const handles = new Map<string, MarkupDocHandle>();

function notify(handle: MarkupDocHandle): void {
	for (const listener of Array.from(handle.listeners)) listener();
}

function setSyncState(handle: MarkupDocHandle, next: MarkupSyncState): void {
	if (handle.syncState === next) return;
	handle.syncState = next;
	notify(handle);
}

/** The comment number counter, or the highest number actually in use if that's somehow higher. */
function nextCommentNumber(handle: MarkupDocHandle): number {
	let highest = Number(handle.meta.get(LAST_COMMENT_NUMBER)) || 0;
	for (const item of handle.items.values()) {
		if (item && item.kind === 'comment' && Number.isFinite(item.number)) highest = Math.max(highest, item.number);
	}
	return highest + 1;
}

function renumberDuplicateComments(handle: MarkupDocHandle): void {
	const comments = Array.from(handle.items.values()).filter(isMarkup).filter((item): item is CommentMarkup => item.kind === 'comment');
	const counter = Number(handle.meta.get(LAST_COMMENT_NUMBER)) || 0;
	const changes = planCommentRenumbering(comments, counter);
	if (changes.length === 0) return;
	handle.doc.transact(() => {
		for (const change of changes) {
			const current = handle.items.get(change.id);
			// updatedAt is left alone so two devices renumbering at once write identical entries.
			if (current && current.kind === 'comment') handle.items.set(change.id, { ...current, number: change.number });
		}
		handle.meta.set(LAST_COMMENT_NUMBER, Math.max(counter, ...changes.map((change) => change.number)));
	}, RENUMBER_ORIGIN);
}

function scheduleRenumber(handle: MarkupDocHandle): void {
	if (handle.renumberScheduled || handle.editors <= 0) return;
	handle.renumberScheduled = true;
	queueMicrotask(() => {
		handle.renumberScheduled = false;
		// Only with the server's full copy in hand; a half-synced doc could "fix" a clash that isn't one.
		if (handle.destroyed || !handle.provider || !handle.provider.synced || handle.editors <= 0) return;
		renumberDuplicateComments(handle);
	});
}

function connectMarkupDoc(handle: MarkupDocHandle): void {
	if (handle.destroyed || handle.provider || !handle.websocketUrl || !handle.ready) return;
	if (typeof (globalThis as { WebSocket?: unknown }).WebSocket === 'undefined') return;
	// Same settings the note rooms use (DocumentManager): resync every 30 s against silently dropped
	// frames on flaky mobile networks, and a short reconnect backoff.
	const provider = new WebsocketProvider(handle.websocketUrl, `${MARKUP_ROOM_PREFIX}${handle.versionId}`, handle.doc, {
		connect: true,
		resyncInterval: 30_000,
		maxBackoffTime: 5_000,
	});
	handle.provider = provider;
	setSyncState(handle, 'connecting');
	provider.on('status', (event: { status: string }) => {
		if (handle.syncState === 'denied') return;
		if (event.status === 'disconnected') setSyncState(handle, 'offline');
		else if (event.status === 'connected' && !provider.synced) setSyncState(handle, 'connecting');
	});
	provider.on('sync', (synced: boolean) => {
		if (!synced || handle.syncState === 'denied') return;
		setSyncState(handle, 'synced');
		// By now this device's changes have gone to the server in the sync handshake.
		setMarkupUnsynced(handle.versionId, false);
		scheduleRenumber(handle);
	});
	provider.on('connection-close', (event: CloseEvent | null) => {
		// 1008 is the server refusing the room: no access, not signed in, or the document is gone.
		// "read-only" is a viewer's device trying to write, which is only ever a stray change; the
		// provider can reconnect from that one.
		if (event && event.code === 1008 && event.reason !== 'read-only') {
			provider.disconnect();
			setSyncState(handle, 'denied');
			// Nothing waiting here can ever upload, so don't keep warning about it at sign-out.
			setMarkupUnsynced(handle.versionId, false);
		}
	});
}

function destroyHandle(handle: MarkupDocHandle): void {
	if (handle.destroyed) return;
	handle.destroyed = true;
	if (handle.releaseTimer != null) clearTimeout(handle.releaseTimer);
	handle.releaseTimer = null;
	handle.provider?.destroy();
	handle.provider = null;
	handle.undo.destroy();
	void handle.persistence?.destroy();
	if (handle.ownsDoc) handle.doc.destroy();
	notify(handle);
}

/** The markup maps on a doc, and the undo stack over them. Same names in a version's doc and a drawing note's. */
function markupMaps(doc: Y.Doc): Pick<MarkupDocHandle, 'items' | 'replies' | 'scales' | 'pageNames' | 'layers' | 'bookmarks' | 'blankPages' | 'overlays' | 'meta' | 'undo'> {
	const items = doc.getMap<Markup>('markups');
	const replies = doc.getMap<MarkupReply>('replies');
	const scales = doc.getMap<PageScale>('scales');
	const pageNames = doc.getMap<string>('pageNames');
	const layers = doc.getMap<MarkupLayerDef>('layers');
	const bookmarks = doc.getMap<PdfBookmark>('bookmarks');
	const blankPages = doc.getMap<BlankPage>('blankPages');
	const overlays = doc.getMap<SheetOverlay>('overlays');
	const meta = doc.getMap<unknown>('meta');
	// captureTimeout 0: every stroke is its own undo step, however quickly you draw the next one.
	// The comment counter (meta) is deliberately not undoable: undoing a new comment must not hand
	// its number to the next one. Layers are: deleting one takes its markup with it, and Undo has to
	// bring both back together. Bookmarks aren't: the undo button belongs to the drawing, and Ctrl+Z
	// after a stroke shouldn't quietly take away a bookmark made five minutes earlier.
	// Blank pages are, like layers: deleting one takes what was drawn on it, and Undo brings both back.
	const undo = new Y.UndoManager([items, replies, scales, pageNames, layers, blankPages, overlays], { trackedOrigins: new Set([LOCAL_ORIGIN]), captureTimeout: 0 });
	return { items, replies, scales, pageNames, layers, bookmarks, blankPages, overlays, meta, undo };
}

function acquireMarkupDoc(versionId: string, options: { websocketUrl: string | null; canEdit: boolean }): MarkupDocHandle {
	const existing = handles.get(versionId);
	if (existing && !existing.destroyed) {
		existing.refs += 1;
		if (options.canEdit) existing.editors += 1;
		if (existing.releaseTimer != null) {
			clearTimeout(existing.releaseTimer);
			existing.releaseTimer = null;
		}
		if (!existing.websocketUrl && options.websocketUrl) {
			existing.websocketUrl = options.websocketUrl;
			connectMarkupDoc(existing);
		}
		return existing;
	}
	const doc = new Y.Doc();
	const { items, replies, scales, pageNames, layers, bookmarks, blankPages, overlays, meta, undo } = markupMaps(doc);
	let persistence: IndexeddbPersistence | null = null;
	try {
		persistence = new IndexeddbPersistence(markupDatabaseName(versionId), doc);
	} catch {
		// Private browsing with storage blocked: markup still works for this session.
	}
	const handle: MarkupDocHandle = {
		versionId,
		doc,
		items,
		replies,
		scales,
		pageNames,
		layers,
		bookmarks,
		blankPages,
		overlays,
		meta,
		undo,
		persistence,
		provider: null,
		websocketUrl: options.websocketUrl,
		ready: !persistence,
		whenReady: Promise.resolve(),
		refs: 1,
		editors: options.canEdit ? 1 : 0,
		releaseTimer: null,
		syncState: 'local',
		listeners: new Set(),
		renumberScheduled: false,
		destroyed: false,
		ownsDoc: true,
	};
	handles.set(versionId, handle);
	rememberMarkupVersion(versionId);

	doc.on('update', (_update: Uint8Array, origin: unknown) => {
		if (origin === handle.persistence) return;
		if (origin === handle.provider) {
			// Someone else's markup arrived: maybe a comment number clash with one made here offline.
			scheduleRenumber(handle);
			return;
		}
		// A change made on this device. Connected and synced, it's already on its way to the server.
		const provider = handle.provider;
		if (!provider || !provider.wsconnected || !provider.synced) setMarkupUnsynced(versionId, true);
	});

	// The device copy loads first, then the server connection opens, so offline work is part of the
	// very first sync instead of racing it.
	const markReady = (): void => {
		handle.ready = true;
		connectMarkupDoc(handle);
		notify(handle);
	};
	if (persistence) {
		handle.whenReady = persistence.whenSynced
			.then(() => undefined)
			.catch(() => undefined)
			.finally(markReady);
	} else {
		markReady();
	}
	return handle;
}

function releaseMarkupDoc(versionId: string, canEdit: boolean): void {
	const handle = handles.get(versionId);
	if (!handle || handle.destroyed) return;
	handle.refs -= 1;
	if (canEdit) handle.editors = Math.max(0, handle.editors - 1);
	if (handle.refs > 0) return;
	handle.releaseTimer = setTimeout(() => {
		if (handle.refs > 0) return;
		if (handles.get(versionId) === handle) handles.delete(versionId);
		destroyHandle(handle);
	}, RELEASE_DELAY_MS);
}

// A drawing keeps its markup in the note's own doc, which DocumentManager already saves, syncs,
// shares, moves and trashes like any note. So there's no room to join and no device copy to open
// here: just the maps and an undo stack over them, one handle per doc for whatever shows it.
const boundHandles = new WeakMap<Y.Doc, MarkupDocHandle>();

function acquireBoundDoc(doc: Y.Doc, canEdit: boolean): MarkupDocHandle {
	const existing = boundHandles.get(doc);
	if (existing && !existing.destroyed) {
		existing.refs += 1;
		if (canEdit) existing.editors += 1;
		if (existing.releaseTimer != null) {
			clearTimeout(existing.releaseTimer);
			existing.releaseTimer = null;
		}
		return existing;
	}
	const handle: MarkupDocHandle = {
		versionId: '',
		doc,
		...markupMaps(doc),
		persistence: null,
		provider: null,
		websocketUrl: null,
		ready: true,
		whenReady: Promise.resolve(),
		refs: 1,
		editors: canEdit ? 1 : 0,
		releaseTimer: null,
		syncState: 'local',
		listeners: new Set(),
		renumberScheduled: false,
		destroyed: false,
		ownsDoc: false,
	};
	// A drawing's page colour lives in the note's own metadata (`drawingBackgroundColor`), and a
	// bucket tap that misses a shape and floods the page has to come back on Undo like any stroke.
	// Safe to put the whole map in scope: only LOCAL_ORIGIN writes are tracked, and setPageColor is
	// the one thing that writes metadata with it.
	handle.undo.addToScope(doc.getMap('metadata'));
	boundHandles.set(doc, handle);
	return handle;
}

function releaseBoundDoc(doc: Y.Doc, canEdit: boolean): void {
	const handle = boundHandles.get(doc);
	if (!handle || handle.destroyed) return;
	handle.refs -= 1;
	if (canEdit) handle.editors = Math.max(0, handle.editors - 1);
	if (handle.refs > 0) return;
	// The same grace period as a version's doc: a quick close and reopen keeps its undo stack.
	handle.releaseTimer = setTimeout(() => {
		if (handle.refs > 0) return;
		if (boundHandles.get(doc) === handle) boundHandles.delete(doc);
		destroyHandle(handle);
	}, RELEASE_DELAY_MS);
}

// Sign-out: close every open markup doc now, so the IndexedDB deletes in core/markupSync.ts go through.
if (typeof window !== 'undefined') {
	window.addEventListener(MARKUP_LOGOUT_EVENT, () => {
		for (const handle of Array.from(handles.values())) destroyHandle(handle);
		handles.clear();
	});
}

/** What a doc holds right now: markup and replies checked and in the order they were made, plus page scales, layers and bookmarks. */
function sameBlankPages(left: readonly BlankPage[], right: readonly BlankPage[]): boolean {
	if (left.length !== right.length) return false;
	const byId = new Map(left.map((blank) => [blank.id, blank]));
	return right.every((blank) => {
		const other = byId.get(blank.id);
		return Boolean(other)
			&& other!.page === blank.page
			&& other!.after === blank.after
			&& other!.width === blank.width
			&& other!.height === blank.height
			&& other!.paper === blank.paper
			&& other!.createdAt === blank.createdAt;
	});
}

type MarkupMaps = Pick<MarkupDocHandle, 'items' | 'replies' | 'scales' | 'pageNames' | 'layers' | 'bookmarks' | 'blankPages' | 'overlays'>;

function mapsOf(doc: Y.Doc): MarkupMaps {
	return {
		items: doc.getMap('markups'),
		replies: doc.getMap('replies'),
		scales: doc.getMap('scales'),
		pageNames: doc.getMap('pageNames'),
		layers: doc.getMap('layers'),
		bookmarks: doc.getMap('bookmarks'),
		blankPages: doc.getMap('blankPages'),
		overlays: doc.getMap('overlays'),
	};
}

/** Everything in a markup doc that was loaded some other way than opening its room (an export). */
export const readMarkupContents = (doc: Y.Doc) => readHandleContents(mapsOf(doc));

function readHandleContents(handle: MarkupMaps): { items: Markup[]; replies: MarkupReply[]; pageScales: Map<number, PageScale>; pageNames: Map<number, string>; layers: MarkupLayerDef[]; bookmarks: PdfBookmark[]; blankPages: BlankPage[]; overlays: SheetOverlay[] } {
	// Bottom of the stack first: the page draws in this order and picks from the end.
	const items = Array.from(handle.items.values())
		.filter(isMarkup)
		.sort(compareMarkupStack);
	const replies = Array.from(handle.replies.values())
		.filter(isMarkupReply)
		.sort((left, right) => left.createdAt - right.createdAt || (left.id < right.id ? -1 : 1));
	const pageScales = new Map<number, PageScale>();
	for (const scale of handle.scales.values()) {
		if (isPageScale(scale)) pageScales.set(scale.page, scale);
	}
	const pageNames = new Map<number, string>();
	for (const [key, label] of handle.pageNames.entries()) {
		const page = Number(key);
		if (!Number.isInteger(page) || page < 1) continue;
		if (typeof label !== 'string') continue;
		const trimmed = label.trim();
		if (trimmed) pageNames.set(page, trimmed);
	}
	const bookmarks = sortBookmarks(Array.from(handle.bookmarks.values()).filter(isPdfBookmark));
	const blankPages = Array.from(handle.blankPages.values()).filter(isBlankPage);
	const overlays = Array.from(handle.overlays.values())
		.filter(isSheetOverlay)
		.sort((left, right) => left.createdAt - right.createdAt || (left.id < right.id ? -1 : 1));
	return { items, replies, pageScales, pageNames, layers: orderedLayers(handle.layers.values()), bookmarks, blankPages, overlays };
}

/**
 * One version's markup, read once without opening the viewer (the document list's download menu).
 * The device copy loads first; with a server address and a connection it then waits up to
 * `timeoutMs` for the server's copy too, so markup drawn on another device counts. Offline, refused
 * or slow, it answers with what this device has.
 */
export async function readMarkupSnapshot(
	versionId: string,
	options: { websocketUrl: string | null; timeoutMs?: number },
): Promise<{ items: readonly Markup[]; replies: readonly MarkupReply[]; pageScales: ReadonlyMap<number, PageScale>; layers: readonly MarkupLayerDef[]; blankPages: readonly BlankPage[]; overlays: readonly SheetOverlay[] }> {
	const handle = acquireMarkupDoc(versionId, { websocketUrl: options.websocketUrl, canEdit: false });
	try {
		await handle.whenReady;
		const online = typeof navigator === 'undefined' || navigator.onLine !== false;
		if (options.websocketUrl && online && !handle.destroyed && handle.syncState !== 'synced' && handle.syncState !== 'denied') {
			await new Promise<void>((resolve) => {
				const timer = setTimeout(done, options.timeoutMs ?? SNAPSHOT_SYNC_TIMEOUT_MS);
				function done(): void {
					clearTimeout(timer);
					handle.listeners.delete(check);
					resolve();
				}
				function check(): void {
					if (handle.syncState === 'synced' || handle.syncState === 'denied' || handle.destroyed) done();
				}
				handle.listeners.add(check);
				check();
			});
		}
		return readHandleContents(handle);
	} finally {
		releaseMarkupDoc(versionId, false);
	}
}

/**
 * Background upload of one version's waiting markup (core/markupSync.ts): open the doc from the
 * device copy, let it sync, and close it again. Resolves true once the server has it.
 */
export function syncMarkupVersionInBackground(versionId: string, websocketUrl: string): Promise<boolean> {
	const handle = acquireMarkupDoc(versionId, { websocketUrl, canEdit: false });
	return new Promise((resolve) => {
		let finished = false;
		let timer: ReturnType<typeof setTimeout> | null = null;
		const finish = (synced: boolean): void => {
			if (finished) return;
			finished = true;
			handle.listeners.delete(check);
			if (timer != null) clearTimeout(timer);
			releaseMarkupDoc(versionId, false);
			resolve(synced);
		};
		function check(): void {
			if (handle.syncState === 'synced') finish(true);
			else if (handle.syncState === 'denied' || handle.destroyed) finish(false);
		}
		handle.listeners.add(check);
		timer = setTimeout(() => finish(false), BACKGROUND_SYNC_TIMEOUT_MS);
		check();
	});
}

export type AddBlankPageArgs = {
	after: number;
	width: number;
	height: number;
	paper: BlankPaper;
	/**
	 * Its place among the pages after the same real page (buildSheets orders those by createdAt).
	 * Left out: now, so it goes last. A drawing has no real pages, so every page is "after 0" and
	 * this is the only way to put a new one in the middle.
	 */
	createdAt?: number;
	/** Pages to store in the same transaction if they aren't yet (a drawing's implied first page). */
	alsoStore?: readonly BlankPage[];
};

export type PdfMarkup = {
	/** Stored markup has loaded (a blank page before this may just mean "not read yet"). */
	ready: boolean;
	items: readonly Markup[];
	/** Replies to comments, oldest first. */
	replies: readonly MarkupReply[];
	canUndo: boolean;
	canRedo: boolean;
	syncState: MarkupSyncState;
	/** This device has changes the server hasn't had yet. */
	unsynced: boolean;
	/** Each page's scale for measurements (pages without one aren't in the map). */
	pageScales: ReadonlyMap<number, PageScale>;
	/** Sets a page's scale, or clears it with null. Undoable, and synced like the markup. */
	setPageScale: (page: number, scale: PageScale | null) => void;
	/** Each page's label (pages without one aren't in the map). */
	pageNames: ReadonlyMap<number, string>;
	/** Renames a page for everyone, or clears the name with an empty string. */
	setPageName: (page: number, name: string) => void;
	/** Pages added to this version in its markup, in no particular order (buildSheets orders them). */
	blankPages: readonly BlankPage[];
	/** Adds a blank page after real page `after` (0: before the first). Returns its page number. Undoable. */
	addBlankPage: (args: AddBlankPageArgs) => number | null;
	/** Removes a blank page and everything drawn on it, as one undo step. */
	removeBlankPage: (page: number) => void;
	/** Gives a blank page a new size. What's drawn on it stays where it is. Undoable. */
	resizeBlankPage: (args: ResizeBlankPageArgs) => void;
	/** Drawings only: the colour every page is painted (the note's `drawingBackgroundColor`). Undoable. */
	setPageColor: (color: string) => void;
	/** Other pages of this PDF laid over sheets, oldest first. */
	overlays: readonly SheetOverlay[];
	/** Adds or replaces an overlay (placing, aligning, tinting). Undoable. */
	putOverlay: (overlay: SheetOverlay) => void;
	removeOverlay: (id: string) => void;
	/** Every layer, bottom first, always including base. The same array for as long as no layer
	 *  changes, so drawing a stroke doesn't re-render every page's layers. */
	layers: readonly MarkupLayerDef[];
	/** Creates or updates layers (name, colour, order), all as one undo step. */
	putLayers: (layers: readonly MarkupLayerDef[]) => void;
	/** Deletes a layer and every markup on it, as one undo step. The base layer can't be deleted. */
	deleteLayer: (layerId: string) => void;
	/** Moves markups onto a layer, as one undo step. Comments aren't on layers and are left alone. */
	moveToLayer: (ids: readonly string[], layerId: string) => void;
	/** Every bookmark in reading order. The same array for as long as none changes. */
	bookmarks: readonly PdfBookmark[];
	/** Adds a bookmark, or replaces the one with the same id (a rename). Shared, not undoable. */
	putBookmark: (bookmark: PdfBookmark) => void;
	removeBookmark: (id: string) => void;
	/** Adds a markup, or replaces the one with the same id (moves, resizes, recolours, text edits). */
	add: (markup: Markup) => void;
	/** Adds or replaces several at once as a single undo step. Group moves and paste use this. */
	addMany: (markups: readonly Markup[]) => void;
	/** Saves a new comment with the next number. Returns it as saved. */
	addComment: (comment: CommentMarkup) => CommentMarkup | null;
	/** The number the next new comment will get. */
	peekCommentNumber: () => number;
	addReply: (reply: MarkupReply) => void;
	removeReply: (replyId: string) => void;
	/** Removes markups (and the replies of any comments among them). */
	removeMany: (ids: readonly string[]) => void;
	undo: () => void;
	redo: () => void;
	/**
	 * Hears about markup someone else added or changed, as it arrives from the server (never this
	 * device's own saves, undo, or saved copy loading). Returns the unsubscribe.
	 */
	subscribeRemoteChanges: (listener: RemoteMarkupListener) => () => void;
};

/** knownLayerIds: every layer in the doc as the change landed, base included. */
export type RemoteMarkupListener = (changes: readonly RemoteMarkupChange[], knownLayerIds: ReadonlySet<string>) => void;

/** Who's saving, stamped on every markup as `editedBy`. A ref, read at save time. */
type MarkupEditorRef = { readonly current: MarkupAuthor | null };

type MarkupSnapshot = Pick<PdfMarkup, 'ready' | 'items' | 'replies' | 'canUndo' | 'canRedo' | 'syncState' | 'unsynced' | 'pageScales' | 'pageNames' | 'layers' | 'bookmarks' | 'blankPages' | 'overlays'>;

/** Long enough for "Level 3 — Mechanical (Rev C)", short enough not to wreck the list. */
export const MAX_PAGE_NAME_LENGTH = 80;

const NO_SCALES: ReadonlyMap<number, PageScale> = new Map();
const NO_PAGE_NAMES: ReadonlyMap<number, string> = new Map();
const NO_LAYERS: readonly MarkupLayerDef[] = Object.freeze(orderedLayers([]));
const NO_BOOKMARKS: readonly PdfBookmark[] = Object.freeze([]);
const NO_BLANK_PAGES: readonly BlankPage[] = [];
const NO_OVERLAYS: readonly SheetOverlay[] = [];
const EMPTY_SNAPSHOT: MarkupSnapshot = { ready: false, items: [], replies: [], canUndo: false, canRedo: false, syncState: 'local', unsynced: false, pageScales: NO_SCALES, pageNames: NO_PAGE_NAMES, layers: NO_LAYERS, bookmarks: NO_BOOKMARKS, blankPages: NO_BLANK_PAGES, overlays: NO_OVERLAYS };

/** Where a hook's handle comes from and goes back to. unsyncedKey: the version whose waiting changes it reports. */
type MarkupHandleSource = { acquire: () => MarkupDocHandle; release: () => void; unsyncedKey: string | null };

/** A document version's markup: its own doc, saved on this device and synced through its markup room. */
export function usePdfMarkup(
	versionId: string | null,
	options: {
		websocketUrl: string | null;
		canEdit: boolean;
		/** The layer new markup goes on. A ref, because the viewer only knows it once the layers
		 *  this hook returns have been read; read at save time, so it's always the current one. */
		activeLayerRef?: { readonly current: string };
		editorRef?: MarkupEditorRef;
	},
): PdfMarkup {
	const { websocketUrl, canEdit, activeLayerRef, editorRef } = options;
	const source = React.useMemo<MarkupHandleSource | null>(() => (versionId
		? {
			acquire: () => acquireMarkupDoc(versionId, { websocketUrl, canEdit }),
			release: () => releaseMarkupDoc(versionId, canEdit),
			unsyncedKey: versionId,
		}
		: null), [canEdit, versionId, websocketUrl]);
	return useMarkupHandle(source, activeLayerRef, editorRef);
}

/**
 * A drawing note's markup: the same maps, kept in the note's own doc (which DocumentManager saves
 * and syncs), so everything that works on a PDF's markup works on a drawing's unchanged.
 */
export function useDocMarkup(
	doc: Y.Doc | null,
	options: { canEdit: boolean; activeLayerRef?: { readonly current: string }; editorRef?: MarkupEditorRef },
): PdfMarkup {
	const { canEdit, activeLayerRef, editorRef } = options;
	const source = React.useMemo<MarkupHandleSource | null>(() => (doc
		? { acquire: () => acquireBoundDoc(doc, canEdit), release: () => releaseBoundDoc(doc, canEdit), unsyncedKey: null }
		: null), [canEdit, doc]);
	return useMarkupHandle(source, activeLayerRef, editorRef);
}

/**
 * Wires on anything just saved or deleted, routed again in the same transaction (wires.ts), so a
 * moved symbol and its wires are one Undo step and one update for collaborators. Signed like any
 * other save. Most documents have no wires at all, and then this is one look through the list.
 */
function followAttachedWires(handle: MarkupDocHandle, changedIds: readonly string[], editor: MarkupAuthor | null | undefined, pages: Iterable<number> = []): void {
	let items = Array.from(handle.items.values()).filter(isMarkup);
	if (!items.some(isWire)) return;
	const followed = routeWires(changedIds, items, Date.now());
	for (const wire of followed) handle.items.set(wire.id, stampEditor(wire, editor));
	// Then the wire numbers on every page this touched (wireNumbers.ts), from the wires as just routed:
	// a new rung gets its number, a joined net the lower of its two, in the same Undo step.
	const touched = new Set(pages);
	for (const wire of followed) touched.add(wire.page);
	if (touched.size === 0) return;
	if (followed.length > 0) items = Array.from(handle.items.values()).filter(isMarkup);
	for (const page of touched) {
		for (const wire of numberWires(items, page, Date.now())) handle.items.set(wire.id, stampEditor(wire, editor));
	}
}

/**
 * Saves a batch, plus the joints it makes: a symbol dropped or moved so a terminal touches another
 * part's terminal or a rail is pulled onto it and wired there (wireKiss.ts). Must run inside the
 * caller's transaction so it's the same Undo step as the move. Returns every id saved, new wires
 * included, for followAttachedWires.
 */
function saveWithJoints(handle: MarkupDocHandle, markups: readonly Markup[], activeLayerId: string, editor: MarkupAuthor | null | undefined): string[] {
	const lookup = (id: string): Markup | undefined => {
		const item = handle.items.get(id);
		return item && isMarkup(item) ? item : undefined;
	};
	const hasSymbol = markups.some((markup) => markup.kind === 'symbol');
	const joints = hasSymbol
		? kissingWires(markups, lookup, Array.from(handle.items.values()).filter(isMarkup), Date.now(), createMarkupId)
		: { markups: markups as Markup[], wires: [] };
	const all = [...joints.markups, ...joints.wires];
	for (const markup of all) handle.items.set(markup.id, stampEditor(stampLayer(markup, handle.items.get(markup.id), activeLayerId), editor));
	return all.map((markup) => markup.id);
}

/** The markup as saved: signed by whoever is saving it (comments carry their own author and aren't on layers). */
function stampEditor<T extends Markup>(markup: T, editor: MarkupAuthor | null | undefined): T {
	if (!editor || markup.kind === 'comment') return markup;
	return { ...markup, editedBy: editor };
}

function useMarkupHandle(source: MarkupHandleSource | null, activeLayerRef?: { readonly current: string }, editorRef?: MarkupEditorRef): PdfMarkup {
	const [snapshot, setSnapshot] = React.useState<MarkupSnapshot>(EMPTY_SNAPSHOT);
	const handleRef = React.useRef<MarkupDocHandle | null>(null);
	const remoteListenersRef = React.useRef(new Set<RemoteMarkupListener>());

	React.useEffect(() => {
		if (!source) {
			setSnapshot(EMPTY_SNAPSHOT);
			return;
		}
		const handle = source.acquire();
		handleRef.current = handle;
		let active = true;
		const publish = (): void => {
			if (!active || handle.destroyed) return;
			const { items, replies, pageScales, pageNames, layers, bookmarks, blankPages, overlays } = readHandleContents(handle);
			setSnapshot((previous) => ({
				ready: handle.ready,
				items,
				replies,
				pageScales,
				pageNames,
				// Kept as the same array while nothing about the layers changed: everything that draws
				// a page depends on it, and a fresh array per stroke would redraw every page.
				layers: sameLayers(previous.layers, layers) ? previous.layers : layers,
				bookmarks: sameBookmarks(previous.bookmarks, bookmarks) ? previous.bookmarks : bookmarks,
				// Same array while they haven't changed: the viewer rebuilds its page list from it.
				blankPages: sameBlankPages(previous.blankPages, blankPages) ? previous.blankPages : blankPages,
				// Same reason: every page with an overlay redraws it when this changes.
				overlays: JSON.stringify(previous.overlays) === JSON.stringify(overlays) ? previous.overlays : overlays,
				canUndo: handle.undo.canUndo(),
				canRedo: handle.undo.canRedo(),
				syncState: handle.syncState,
				unsynced: source.unsyncedKey ? isMarkupUnsynced(source.unsyncedKey) : false,
			}));
		};
		// Someone else's markup arriving. The server connection is the only origin that counts: this
		// device's own saves are LOCAL_ORIGIN, its undo is the UndoManager, and its saved copy loading
		// is the IndexedDB persistence. That covers drawings too, whose doc DocumentManager connects
		// with its own provider (same class).
		const announceRemote = (event: Y.YMapEvent<Markup>, transaction: Y.Transaction): void => {
			if (!active || handle.destroyed || remoteListenersRef.current.size === 0) return;
			const origin = transaction.origin;
			if (!(origin instanceof WebsocketProvider)) return;
			// y-websocket sets `synced` only after applying the first sync's reply, so while that catch-up
			// is being applied it still reads false: work done while this device was away.
			const changes = remoteMarkupChanges(event as Y.YMapEvent<unknown>, handle.items as Y.Map<unknown>, origin.synced);
			if (changes.length === 0) return;
			// Read from the doc now, not from the last render: a layer that came in with this same
			// update has to be found, or its strokes would read as base.
			const knownLayerIds = new Set(orderedLayers(handle.layers.values()).map((layer) => layer.id));
			for (const listener of Array.from(remoteListenersRef.current)) listener(changes, knownLayerIds);
		};
		handle.items.observe(publish);
		handle.items.observe(announceRemote);
		handle.replies.observe(publish);
		handle.scales.observe(publish);
		handle.pageNames.observe(publish);
		handle.layers.observe(publish);
		handle.bookmarks.observe(publish);
		handle.blankPages.observe(publish);
		handle.overlays.observe(publish);
		handle.undo.on('stack-item-added', publish);
		handle.undo.on('stack-item-popped', publish);
		handle.undo.on('stack-cleared', publish);
		handle.listeners.add(publish);
		const unsubscribeRegistry = subscribeMarkupRegistry(publish);
		void handle.whenReady.then(publish);
		publish();
		return () => {
			active = false;
			if (!handle.destroyed) {
				handle.items.unobserve(publish);
				handle.items.unobserve(announceRemote);
				handle.replies.unobserve(publish);
				handle.scales.unobserve(publish);
				handle.pageNames.unobserve(publish);
				handle.layers.unobserve(publish);
				handle.bookmarks.unobserve(publish);
				handle.blankPages.unobserve(publish);
				handle.overlays.unobserve(publish);
				handle.undo.off('stack-item-added', publish);
				handle.undo.off('stack-item-popped', publish);
				handle.undo.off('stack-cleared', publish);
			}
			handle.listeners.delete(publish);
			unsubscribeRegistry();
			if (handleRef.current === handle) handleRef.current = null;
			source.release();
		};
	}, [source]);

	// Every save goes through here, so this is the one place that decides a markup's layer: new
	// markup lands on the layer being drawn on, and an edit stays on the layer it's already on
	// whatever the code that built the edited copy remembered to carry over (stampLayer).
	const add = React.useCallback((markup: Markup): void => {
		const handle = handleRef.current;
		if (!handle || handle.destroyed) return;
		const active = activeLayerRef?.current ?? BASE_LAYER_ID;
		const editor = editorRef?.current;
		handle.doc.transact(() => {
			const saved = saveWithJoints(handle, [markup], active, editor);
			followAttachedWires(handle, saved, editor, [markup.page]);
		}, LOCAL_ORIGIN);
	}, [activeLayerRef, editorRef]);

	const addMany = React.useCallback((markups: readonly Markup[]): void => {
		const handle = handleRef.current;
		if (!handle || handle.destroyed || markups.length === 0) return;
		const active = activeLayerRef?.current ?? BASE_LAYER_ID;
		// One transaction, same reason removeMany is one: moving twelve selected markups is a
		// single thing the user did, so Ctrl+Z has to put all twelve back at once. With
		// captureTimeout 0 on the UndoManager, twelve separate add() calls would be twelve
		// separate undo steps, which is maddening.
		const editor = editorRef?.current;
		handle.doc.transact(() => {
			const saved = saveWithJoints(handle, markups, active, editor);
			followAttachedWires(handle, saved, editor, markups.map((markup) => markup.page));
		}, LOCAL_ORIGIN);
	}, [activeLayerRef, editorRef]);

	const putLayers = React.useCallback((layers: readonly MarkupLayerDef[]): void => {
		const handle = handleRef.current;
		if (!handle || handle.destroyed || layers.length === 0) return;
		handle.doc.transact(() => {
			for (const layer of layers) handle.layers.set(layer.id, layer);
		}, LOCAL_ORIGIN);
	}, []);

	const deleteLayer = React.useCallback((layerId: string): void => {
		const handle = handleRef.current;
		if (!handle || handle.destroyed || layerId === BASE_LAYER_ID) return;
		// Resolved the same way the page draws them, so what goes is exactly what was on it.
		const known = new Set(orderedLayers(handle.layers.values()).map((layer) => layer.id));
		const editor = editorRef?.current;
		handle.doc.transact(() => {
			const deleted: string[] = [];
			const pages = new Set<number>();
			for (const [id, item] of Array.from(handle.items.entries())) {
				if (item && item.kind !== 'comment' && layerOf(item, known) === layerId) {
					handle.items.delete(id);
					deleted.push(id);
					pages.add(item.page);
				}
			}
			handle.layers.delete(layerId);
			// A wire on another layer that was attached to something on this one keeps a loose end.
			followAttachedWires(handle, deleted, editor, pages);
		}, LOCAL_ORIGIN);
	}, [editorRef]);

	const moveToLayer = React.useCallback((ids: readonly string[], layerId: string): void => {
		const handle = handleRef.current;
		if (!handle || handle.destroyed || ids.length === 0) return;
		const updatedAt = Date.now();
		const editor = editorRef?.current;
		handle.doc.transact(() => {
			for (const id of ids) {
				const item = handle.items.get(id);
				if (!item || item.kind === 'comment') continue;
				const moved = withLayer(item, layerId);
				if (moved !== item) handle.items.set(id, stampEditor({ ...moved, updatedAt }, editor));
			}
		}, LOCAL_ORIGIN);
	}, [editorRef]);

	const addComment = React.useCallback((comment: CommentMarkup): CommentMarkup | null => {
		const handle = handleRef.current;
		if (!handle || handle.destroyed) return null;
		const saved: CommentMarkup = { ...comment, number: nextCommentNumber(handle) };
		handle.doc.transact(() => {
			handle.meta.set(LAST_COMMENT_NUMBER, saved.number);
			handle.items.set(saved.id, saved);
		}, LOCAL_ORIGIN);
		return saved;
	}, []);

	const peekCommentNumber = React.useCallback((): number => {
		const handle = handleRef.current;
		return handle && !handle.destroyed ? nextCommentNumber(handle) : 1;
	}, []);

	const addReply = React.useCallback((reply: MarkupReply): void => {
		const handle = handleRef.current;
		if (!handle || handle.destroyed) return;
		handle.doc.transact(() => handle.replies.set(reply.id, reply), LOCAL_ORIGIN);
	}, []);

	const removeReply = React.useCallback((replyId: string): void => {
		const handle = handleRef.current;
		if (!handle || handle.destroyed) return;
		handle.doc.transact(() => handle.replies.delete(replyId), LOCAL_ORIGIN);
	}, []);

	const setPageScale = React.useCallback((page: number, scale: PageScale | null): void => {
		const handle = handleRef.current;
		if (!handle || handle.destroyed) return;
		handle.doc.transact(() => {
			if (scale) handle.scales.set(String(page), { ...scale, page });
			else handle.scales.delete(String(page));
		}, LOCAL_ORIGIN);
	}, []);

	const setPageName = React.useCallback((page: number, name: string): void => {
		const handle = handleRef.current;
		if (!handle || handle.destroyed) return;
		const trimmed = name.trim().slice(0, MAX_PAGE_NAME_LENGTH);
		handle.doc.transact(() => {
			if (trimmed) handle.pageNames.set(String(page), trimmed);
			else handle.pageNames.delete(String(page));
		}, LOCAL_ORIGIN);
	}, []);

	const putBookmark = React.useCallback((bookmark: PdfBookmark): void => {
		const handle = handleRef.current;
		if (!handle || handle.destroyed) return;
		const name = bookmark.name.trim().slice(0, MAX_BOOKMARK_NAME_LENGTH);
		if (!name) return;
		// LOCAL_ORIGIN so it's flagged unsynced and uploads like any other change. The undo manager
		// doesn't track this map at all, so it never lands on the undo stack.
		handle.doc.transact(() => handle.bookmarks.set(bookmark.id, { ...bookmark, name }), LOCAL_ORIGIN);
	}, []);

	const removeBookmark = React.useCallback((id: string): void => {
		const handle = handleRef.current;
		if (!handle || handle.destroyed) return;
		handle.doc.transact(() => handle.bookmarks.delete(id), LOCAL_ORIGIN);
	}, []);

	const removeMany = React.useCallback((ids: readonly string[]): void => {
		const handle = handleRef.current;
		if (!handle || handle.destroyed || ids.length === 0) return;
		const removed = new Set(ids);
		const editor = editorRef?.current;
		// One transaction, so an eraser swipe across five markups is one undo step. Wires on what
		// went keep a loose end where it was, in the same step, so Undo reattaches them too.
		handle.doc.transact(() => {
			// The pages they were on, read before they go: deleting a rung can split a net.
			const pages = ids.map((id) => handle.items.get(id)?.page).filter((page): page is number => typeof page === 'number');
			for (const id of ids) handle.items.delete(id);
			for (const [replyId, reply] of handle.replies.entries()) {
				if (reply && removed.has(reply.commentId)) handle.replies.delete(replyId);
			}
			followAttachedWires(handle, ids, editor, pages);
		}, LOCAL_ORIGIN);
	}, [editorRef]);

	const addBlankPage = React.useCallback((args: AddBlankPageArgs): number | null => {
		const handle = handleRef.current;
		if (!handle || handle.destroyed) return null;
		const taken = new Set(Array.from(handle.blankPages.values()).map((blank) => blank?.page));
		for (const extra of args.alsoStore ?? []) taken.add(extra.page);
		let page = newBlankPageNumber();
		while (taken.has(page)) page = newBlankPageNumber();
		const blank: BlankPage = {
			id: createMarkupId(),
			page,
			after: Math.max(0, Math.floor(args.after)),
			width: args.width,
			height: args.height,
			paper: args.paper,
			createdAt: args.createdAt ?? Date.now(),
		};
		// One transaction, so one Undo takes the new page and anything stored alongside it.
		handle.doc.transact(() => {
			for (const extra of args.alsoStore ?? []) {
				if (!handle.blankPages.has(extra.id)) handle.blankPages.set(extra.id, extra);
			}
			handle.blankPages.set(blank.id, blank);
		}, LOCAL_ORIGIN);
		return page;
	}, []);

	const removeBlankPage = React.useCallback((page: number): void => {
		const handle = handleRef.current;
		if (!handle || handle.destroyed) return;
		// One transaction: the page, what's drawn on it, its comments' replies, its name and its scale
		// go together, and come back together on Undo.
		handle.doc.transact(() => {
			for (const [id, blank] of handle.blankPages.entries()) {
				if (blank && blank.page === page) handle.blankPages.delete(id);
			}
			const removed = new Set<string>();
			for (const [id, item] of handle.items.entries()) {
				if (item && item.page === page) {
					removed.add(id);
					handle.items.delete(id);
				}
			}
			for (const [replyId, reply] of handle.replies.entries()) {
				if (reply && removed.has(reply.commentId)) handle.replies.delete(replyId);
			}
			handle.pageNames.delete(String(page));
			handle.scales.delete(String(page));
		}, LOCAL_ORIGIN);
	}, []);

	const resizeBlankPage = React.useCallback((args: ResizeBlankPageArgs): void => {
		const handle = handleRef.current;
		if (!handle || handle.destroyed) return;
		// One transaction, so storing the implied first page and resizing it is a single Undo.
		handle.doc.transact(() => resizeBlankPageIn(handle.blankPages, args), LOCAL_ORIGIN);
	}, []);

	const setPageColor = React.useCallback((color: string): void => {
		const handle = handleRef.current;
		if (!handle || handle.destroyed) return;
		const metadata = handle.doc.getMap<unknown>('metadata');
		// The same colour again isn't a change, and shouldn't cost an empty undo step.
		if (metadata.get('drawingBackgroundColor') === color) return;
		handle.doc.transact(() => metadata.set('drawingBackgroundColor', color), LOCAL_ORIGIN);
	}, []);

	const putOverlay = React.useCallback((overlay: SheetOverlay): void => {
		const handle = handleRef.current;
		if (!handle || handle.destroyed || !isSheetOverlay(overlay)) return;
		handle.doc.transact(() => handle.overlays.set(overlay.id, overlay), LOCAL_ORIGIN);
	}, []);

	const removeOverlay = React.useCallback((id: string): void => {
		const handle = handleRef.current;
		if (!handle || handle.destroyed) return;
		handle.doc.transact(() => handle.overlays.delete(id), LOCAL_ORIGIN);
	}, []);

	const undo = React.useCallback((): void => {
		const handle = handleRef.current;
		if (handle && !handle.destroyed) handle.undo.undo();
	}, []);

	const redo = React.useCallback((): void => {
		const handle = handleRef.current;
		if (handle && !handle.destroyed) handle.undo.redo();
	}, []);

	const subscribeRemoteChanges = React.useCallback((listener: RemoteMarkupListener): (() => void) => {
		remoteListenersRef.current.add(listener);
		return () => {
			remoteListenersRef.current.delete(listener);
		};
	}, []);

	return { ...snapshot, add, addMany, addComment, peekCommentNumber, addReply, removeReply, removeMany, setPageScale, setPageName, addBlankPage, removeBlankPage, resizeBlankPage, setPageColor, putOverlay, removeOverlay, putLayers, deleteLayer, moveToLayer, putBookmark, removeBookmark, undo, redo, subscribeRemoteChanges };
}

/** The shape being drawn right now. Kept out of React state so a stroke doesn't re-render the viewer. */
export type MarkupDraftStore = {
	get: () => Markup | null;
	set: (next: Markup | null) => void;
	subscribe: (listener: () => void) => () => void;
};

export function createMarkupDraftStore(): MarkupDraftStore {
	let current: Markup | null = null;
	const listeners = new Set<() => void>();
	return {
		get: () => current,
		set: (next) => {
			if (next === current) return;
			current = next;
			for (const listener of listeners) listener();
		},
		subscribe: (listener) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
	};
}

export type MarkupGroupDraftStore = {
	get: () => readonly Markup[];
	set: (next: readonly Markup[]) => void;
	subscribe: (listener: () => void) => () => void;
};

/**
 * The same escape hatch as createMarkupDraftStore, for a whole group being dragged. A group move
 * repaints on every pointermove, and routing that through React state re-renders the page
 * component each frame — which is exactly why the single-item draft store exists.
 *
 * `get` must return a stable reference while nothing has changed: useSyncExternalStore compares
 * snapshots by identity and a fresh array every call is an infinite render loop. That bug cost a
 * release to find once already (see the 1.15.1 blank-screen note), so the empty case is a shared
 * frozen constant rather than a new [].
 */
const NO_DRAFT_MARKUPS: readonly Markup[] = Object.freeze([]);

export function createMarkupGroupDraftStore(): MarkupGroupDraftStore {
	let current: readonly Markup[] = NO_DRAFT_MARKUPS;
	const listeners = new Set<() => void>();
	return {
		get: () => current,
		set: (next) => {
			const resolved = next.length === 0 ? NO_DRAFT_MARKUPS : next;
			if (resolved === current) return;
			current = resolved;
			for (const listener of listeners) listener();
		},
		subscribe: (listener) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
	};
}
