import { getPendingAttachmentName, hasPendingAttachmentNames, withAttachmentExtension } from './attachmentNames';
import {
	deleteNoteDocument,
	fetchNoteDocumentManifest,
	listNoteDocuments,
	listNoteDocumentsForDocs,
	NoteDocumentApiError,
	uploadNoteDocuments,
	type NoteDocumentManifestEntry,
	type NoteDocumentManifestResponse,
	type NoteDocumentRecord,
} from './noteDocumentApi';
import { requestPwaBackgroundSync } from './pwa';
import { refuseIfEncryptedDoc } from './e2ee/encryptedWorkspaceSet';

// Offline-first document store:
// - caches the server's document list per note (IndexedDB + memory)
// - keeps a copy of each document's file on the device once fetched
// - queues uploads AND deletes in IndexedDB so both work offline and replay on reconnect
// - exposes one merged view (queued uploads + server list − pending deletes) to the UI

const NOTE_DOCUMENT_CHANGED_EVENT = 'freemannotes:note-documents-changed';


// The type lists live in noteDocumentTypes.ts, which tests and the share target can load without
// this file's PWA and IndexedDB plumbing. Re-exported here so nothing that imported them moves.
export { NOTE_DOCUMENT_ACCEPT, NOTE_DOCUMENT_EXTENSIONS, getNoteDocumentExtension, isSupportedNoteDocumentFile } from './noteDocumentTypes';
import { getNoteDocumentExtension } from './noteDocumentTypes';

type QueuedNoteDocumentRow = {
	id: string;
	userId: string;
	docId: string;
	fileName: string;
	mimeType: string;
	byteSize: number;
	blob: Blob;
	previewDataUrl: string;
	thumbnailDataUrl: string;
	createdAt: string;
	updatedAt: string;
	syncStatus: 'pending' | 'failed';
	lastError: string | null;
	permanentFailure?: boolean;
};

type QueuedNoteDocumentDeleteRow = {
	/** The server document id being deleted. */
	id: string;
	userId: string;
	docId: string;
	createdAt: string;
};

type StoredRemoteNoteDocumentAssetRow = {
	id: string;
	docId: string;
	document: NoteDocumentRecord | null;
	blob: Blob | null;
	originalUrl: string;
	/** The server-made PDF copy of an office file (Gotenberg), so it opens in the viewer offline. */
	viewBlob?: Blob | null;
	viewPdfUrl?: string | null;
	createdAt: string;
	updatedAt: string;
};

const DB_NAME = 'freemannotes.note-documents.v1';
// v4: drops the device-only markup store (markup never synced; it comes back later as
// Yjs data) and adds the delete queue.
const DB_VERSION = 4;
const NOTE_DOCUMENT_QUEUE_STORE = 'note_document_queue';
const NOTE_DOCUMENT_CACHE_STORE = 'note_document_cache';
const NOTE_DOCUMENT_REMOTE_ASSET_STORE = 'note_document_remote_asset';
const NOTE_DOCUMENT_DELETE_QUEUE_STORE = 'note_document_delete_queue';
const LEGACY_NOTE_DOCUMENT_ANNOTATION_STORE = 'note_document_annotation';

// Right after a note moves workspaces, the server can briefly answer "no documents" for
// the new room before its rows catch up. Inside this window an empty answer doesn't wipe
// what the move just carried over. Outside it, an empty list from a successful request is
// the truth — otherwise deleting the last document on one device never reaches another.
const MOVE_EMPTY_LIST_GRACE_MS = 15_000;

const remoteCache = new Map<string, readonly NoteDocumentRecord[]>();
// Notes whose list this device has never had: IndexedDB held no row when it was read, and nothing
// has fetched one since. readStoredRemoteNoteDocuments still caches [] for them (a lot of callers
// lean on that), so without this mark "this note has no documents" and "this device hasn't been
// told yet" look identical. On a fresh install that difference is the whole chip row: the note
// digest says 1, the empty cache said 0, and every PDF card lost its paperclip row for a second or
// two before its own fetch put it back.
const remoteListNeverStored = new Set<string>();
const queuedCache = new Map<string, readonly NoteDocumentRecord[]>();
const pendingDeleteIds = new Map<string, Set<string>>();
const recentMoveTargets = new Map<string, number>();
const pendingRefreshes = new Map<string, Promise<readonly NoteDocumentRecord[]>>();
const pendingFlushes = new Map<string, Promise<void>>();
const flushTimers = new Map<string, number>();
const objectUrlCache = new Map<string, string>();

function parseDocId(docId: string): { workspaceId: string; noteId: string } {
	const normalizedDocId = String(docId || '').trim();
	const separatorIndex = normalizedDocId.indexOf(':');
	if (separatorIndex <= 0) {
		return { workspaceId: '', noteId: normalizedDocId };
	}
	return {
		workspaceId: normalizedDocId.slice(0, separatorIndex),
		noteId: normalizedDocId.slice(separatorIndex + 1),
	};
}

function rewriteNoteDocumentDocId(document: NoteDocumentRecord, targetDocId: string): NoteDocumentRecord {
	const target = parseDocId(targetDocId);
	return {
		...document,
		docId: targetDocId,
		sourceWorkspaceId: target.workspaceId,
		sourceNoteId: target.noteId,
	};
}

function mergeNoteDocumentCache(entries: readonly NoteDocumentRecord[]): readonly NoteDocumentRecord[] {
	const byId = new Map<string, NoteDocumentRecord>();
	for (const entry of entries) {
		byId.set(entry.id, entry);
	}
	return Array.from(byId.values()).sort((left, right) => left.createdAt.localeCompare(right.createdAt));
}

let dbPromise: Promise<IDBDatabase> | null = null;

function isOffline(): boolean {
	return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function nowIso(): string {
	return new Date().toISOString();
}

function createId(prefix: string): string {
	if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
		return `${prefix}:${crypto.randomUUID()}`;
	}
	return `${prefix}:${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36)}`;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error || new Error('IndexedDB request failed'));
	});
}

function transactionToPromise(transaction: IDBTransaction): Promise<void> {
	return new Promise((resolve, reject) => {
		transaction.oncomplete = () => resolve();
		transaction.onerror = () => reject(transaction.error || new Error('IndexedDB transaction failed'));
		transaction.onabort = () => reject(transaction.error || new Error('IndexedDB transaction aborted'));
	});
}

async function openDb(): Promise<IDBDatabase> {
	if (typeof indexedDB === 'undefined') {
		throw new Error('IndexedDB is unavailable');
	}
	if (!dbPromise) {
		dbPromise = new Promise((resolve, reject) => {
			const request = indexedDB.open(DB_NAME, DB_VERSION);
			request.onupgradeneeded = () => {
				const db = request.result;
				if (!db.objectStoreNames.contains(NOTE_DOCUMENT_QUEUE_STORE)) {
					const store = db.createObjectStore(NOTE_DOCUMENT_QUEUE_STORE, { keyPath: 'id' });
					store.createIndex('userId', 'userId', { unique: false });
					store.createIndex('userId_docId', ['userId', 'docId'], { unique: false });
				}
				if (!db.objectStoreNames.contains(NOTE_DOCUMENT_CACHE_STORE)) {
					const store = db.createObjectStore(NOTE_DOCUMENT_CACHE_STORE, { keyPath: 'docId' });
					store.createIndex('docId', 'docId', { unique: true });
				}
				if (!db.objectStoreNames.contains(NOTE_DOCUMENT_REMOTE_ASSET_STORE)) {
					const store = db.createObjectStore(NOTE_DOCUMENT_REMOTE_ASSET_STORE, { keyPath: 'id' });
					store.createIndex('docId', 'docId', { unique: false });
				} else {
					const store = request.transaction?.objectStore(NOTE_DOCUMENT_REMOTE_ASSET_STORE);
					if (store && !store.indexNames.contains('docId')) {
						store.createIndex('docId', 'docId', { unique: false });
					}
				}
				if (!db.objectStoreNames.contains(NOTE_DOCUMENT_DELETE_QUEUE_STORE)) {
					const store = db.createObjectStore(NOTE_DOCUMENT_DELETE_QUEUE_STORE, { keyPath: 'id' });
					store.createIndex('userId', 'userId', { unique: false });
				}
				if (db.objectStoreNames.contains(LEGACY_NOTE_DOCUMENT_ANNOTATION_STORE)) {
					db.deleteObjectStore(LEGACY_NOTE_DOCUMENT_ANNOTATION_STORE);
				}
			};
			request.onsuccess = () => {
				const db = request.result;
				// Another tab upgrading the database has to be able to get in; drop our
				// connection and reopen lazily on the next call.
				db.onversionchange = () => {
					db.close();
					dbPromise = null;
				};
				resolve(db);
			};
			request.onerror = () => {
				dbPromise = null;
				reject(request.error || new Error('IndexedDB open failed'));
			};
		});
	}
	return dbPromise;
}

function ensureObjectUrl(id: string, blob: Blob): string {
	const existing = objectUrlCache.get(id);
	if (existing) return existing;
	const created = URL.createObjectURL(blob);
	objectUrlCache.set(id, created);
	return created;
}

function revokeObjectUrl(id: string): void {
	const url = objectUrlCache.get(id);
	if (!url) return;
	URL.revokeObjectURL(url);
	objectUrlCache.delete(id);
}

function buildQueuedPreviewDataUrl(fileName: string, extension: string): string {
	const label = (extension || 'DOC').slice(0, 4).toUpperCase();
	const title = String(fileName || 'Document').slice(0, 48);
	const svg = `
		<svg width="960" height="1200" viewBox="0 0 960 1200" xmlns="http://www.w3.org/2000/svg">
			<rect width="960" height="1200" rx="72" fill="#f8fafc"/>
			<rect x="64" y="64" width="832" height="1072" rx="56" fill="#ffffff" stroke="#d9e2ec"/>
			<rect x="96" y="96" width="184" height="64" rx="32" fill="#1d4ed8"/>
			<text x="188" y="137" text-anchor="middle" font-family="Georgia, serif" font-size="30" font-weight="700" fill="#ffffff">${label}</text>
			<text x="96" y="258" font-family="Georgia, serif" font-size="36" font-weight="700" fill="#0f172a">${title
				.replace(/&/g, '&amp;')
				.replace(/</g, '&lt;')
				.replace(/>/g, '&gt;')}</text>
			<text x="96" y="1016" font-family="Georgia, serif" font-size="24" fill="#64748b">Queued for upload</text>
		</svg>`;
	return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function toQueuedDocumentRecord(row: QueuedNoteDocumentRow): NoteDocumentRecord {
	const extension = getNoteDocumentExtension(row.fileName, row.mimeType) || 'doc';
	// Local queued documents borrow object URLs and generated placeholder art so they
	// can be browsed before the server has produced permanent preview assets.
	const originalUrl = ensureObjectUrl(row.id, row.blob);
	return {
		id: row.id,
		docId: row.docId,
		sourceWorkspaceId: '',
		sourceNoteId: '',
		versionCount: 1,
		latestVersionNumber: 1,
		conversionStatus: 'NOT_NEEDED',
		viewPdfUrl: null,
		fileName: row.fileName,
		fileExtension: extension,
		mimeType: row.mimeType,
		byteSize: row.byteSize,
		pageCount: null,
		previewWidth: null,
		previewHeight: null,
		thumbnailWidth: null,
		thumbnailHeight: null,
		ocrStatus: 'PENDING',
		ocrText: '',
		ocrError: null,
		// A local record hasn't reached the server yet, so nothing has started reading it. The
		// "Uploading"/"Waiting" badge covers this state; OCR progress only begins after upload.
		ocrPagesTotal: null,
		ocrPagesDone: null,
		ocrStartedAt: null,
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
		originalUrl,
		previewUrl: row.previewDataUrl,
		thumbnailUrl: row.thumbnailDataUrl,
		isLocal: true,
		syncStatus: row.syncStatus === 'failed' ? 'failed' : 'queued',
		lastSyncError: row.lastError,
		syncPermanentFailure: row.permanentFailure === true,
	};
}

/**
 * A rename this device made that the server hasn't confirmed yet, laid over the record the server
 * (or the offline cache) last gave us. '' means "back to the file's own name".
 */
function withPendingName(document: NoteDocumentRecord): NoteDocumentRecord {
	const pendingName = getPendingAttachmentName('document', document.id);
	if (pendingName === undefined) return document;
	const originalFileName = document.originalFileName ?? document.fileName;
	return {
		...document,
		displayName: pendingName || null,
		fileName: pendingName ? withAttachmentExtension(pendingName, originalFileName) : originalFileName,
	};
}

function mergeDocuments(docId: string): readonly NoteDocumentRecord[] {
	const deleting = pendingDeleteIds.get(docId);
	const remote = (remoteCache.get(docId) || []).filter((document) => !deleting || !deleting.has(document.id));
	const queued = queuedCache.get(docId) || [];
	return [...(hasPendingAttachmentNames() ? remote.map(withPendingName) : remote), ...queued];
}

async function writeStoredRemoteDocuments(
	docId: string,
	documents: readonly NoteDocumentRecord[],
	options: { emitChange?: boolean } = {}
): Promise<void> {
	remoteCache.set(docId, documents.slice());
	remoteListNeverStored.delete(docId);
	try {
		const db = await openDb();
		const tx = db.transaction([NOTE_DOCUMENT_CACHE_STORE], 'readwrite');
		tx.objectStore(NOTE_DOCUMENT_CACHE_STORE).put({ docId, documents: documents.slice() });
		await transactionToPromise(tx);
	} catch {
		// Best effort cache only.
	}
	queuedCache.set(docId, queuedCache.get(docId) || []);
	if (options.emitChange !== false) {
		emitNoteDocumentsChanged(docId);
	}
}

async function upsertRemoteAssetRows(rows: readonly StoredRemoteNoteDocumentAssetRow[]): Promise<void> {
	if (rows.length === 0) return;
	const db = await openDb();
	const tx = db.transaction([NOTE_DOCUMENT_REMOTE_ASSET_STORE], 'readwrite');
	const store = tx.objectStore(NOTE_DOCUMENT_REMOTE_ASSET_STORE);
	for (const row of rows) {
		store.put(row);
	}
	await transactionToPromise(tx);
}

async function deleteRemoteAssetRows(ids: readonly string[]): Promise<void> {
	if (ids.length === 0) return;
	const db = await openDb();
	const tx = db.transaction([NOTE_DOCUMENT_REMOTE_ASSET_STORE], 'readwrite');
	const store = tx.objectStore(NOTE_DOCUMENT_REMOTE_ASSET_STORE);
	for (const id of ids) {
		store.delete(id);
	}
	await transactionToPromise(tx);
}

async function readRemoteAssetRowsByDoc(docId: string): Promise<StoredRemoteNoteDocumentAssetRow[]> {
	if (!docId) return [];
	try {
		const db = await openDb();
		const tx = db.transaction([NOTE_DOCUMENT_REMOTE_ASSET_STORE], 'readonly');
		const rows = (await requestToPromise(
			tx.objectStore(NOTE_DOCUMENT_REMOTE_ASSET_STORE).index('docId').getAll(docId)
		)) as StoredRemoteNoteDocumentAssetRow[];
		await transactionToPromise(tx);
		return Array.isArray(rows) ? rows : [];
	} catch {
		return [];
	}
}

async function readRemoteAssetRow(documentId: string): Promise<StoredRemoteNoteDocumentAssetRow | null> {
	if (!documentId) return null;
	try {
		const db = await openDb();
		const tx = db.transaction([NOTE_DOCUMENT_REMOTE_ASSET_STORE], 'readonly');
		const row = (await requestToPromise(tx.objectStore(NOTE_DOCUMENT_REMOTE_ASSET_STORE).get(documentId))) as StoredRemoteNoteDocumentAssetRow | undefined;
		await transactionToPromise(tx);
		return row || null;
	} catch {
		return null;
	}
}

async function fetchBlob(url: string): Promise<Blob | null> {
	if (!url || isOffline()) return null;
	try {
		const response = await fetch(url, { credentials: 'include' });
		if (!response.ok) return null;
		return await response.blob();
	} catch {
		return null;
	}
}

async function syncRemoteNoteDocumentAssetRows(
	docId: string,
	documents: readonly NoteDocumentRecord[],
	options: { emitChange?: boolean } = {}
): Promise<void> {
	if (!docId) return;
	const existingRows = await readRemoteAssetRowsByDoc(docId);
	const existingById = new Map(existingRows.map((row) => [row.id, row]));
	const nextIds = new Set(documents.map((document) => document.id));
	const staleIds = existingRows.filter((row) => !nextIds.has(row.id)).map((row) => row.id);
	if (staleIds.length > 0) {
		await deleteRemoteAssetRows(staleIds);
	}

	const baseRows = documents.map((document) => {
		const existing = existingById.get(document.id);
		// A new version means a new file URL; the old bytes are no use for it.
		const sameFile = existing?.originalUrl === document.originalUrl;
		const sameView = Boolean(document.viewPdfUrl) && existing?.viewPdfUrl === document.viewPdfUrl;
		return {
			id: document.id,
			docId,
			document,
			blob: sameFile ? existing?.blob || null : null,
			originalUrl: document.originalUrl,
			viewBlob: sameView ? existing?.viewBlob || null : null,
			viewPdfUrl: document.viewPdfUrl || null,
			createdAt: existing?.createdAt || document.createdAt,
			updatedAt: document.updatedAt,
		};
	});
	await upsertRemoteAssetRows(baseRows);
	if (isOffline()) return;
	// "Only ones I open": the viewer saves a file when it's opened, nothing else downloads.
	if (readNoteDocumentStorageMode(backgroundSyncUserId) === 'opened') return;

	// Keep a copy of every document on the device so it opens offline (plan decision D3).
	let storedBlob = false;
	const deleting = pendingDeleteIds.get(docId);
	for (const row of baseRows) {
		if (deleting && deleting.has(row.id)) continue;
		let next = row;
		if (!row.blob) {
			const blob = await fetchBlob(row.originalUrl);
			if (blob) next = { ...next, blob };
		}
		// Office files: the PDF copy is what the viewer opens, so it needs saving too.
		if (row.viewPdfUrl && !row.viewBlob) {
			const viewBlob = await fetchBlob(row.viewPdfUrl);
			if (viewBlob) next = { ...next, viewBlob };
		}
		if (next === row) continue;
		await upsertRemoteAssetRows([next]);
		storedBlob = true;
	}
	if (storedBlob && options.emitChange !== false) {
		emitNoteDocumentsChanged(docId);
	}
}

async function readAllQueuedRows(userId: string): Promise<QueuedNoteDocumentRow[]> {
	if (!userId) return [];
	try {
		const db = await openDb();
		const tx = db.transaction([NOTE_DOCUMENT_QUEUE_STORE], 'readonly');
		const rows = (await requestToPromise(tx.objectStore(NOTE_DOCUMENT_QUEUE_STORE).index('userId').getAll(userId))) as QueuedNoteDocumentRow[];
		await transactionToPromise(tx);
		return Array.isArray(rows) ? rows.sort((left, right) => left.createdAt.localeCompare(right.createdAt)) : [];
	} catch {
		return [];
	}
}

async function writeQueuedRows(rows: readonly QueuedNoteDocumentRow[]): Promise<void> {
	if (rows.length === 0) return;
	const db = await openDb();
	const tx = db.transaction([NOTE_DOCUMENT_QUEUE_STORE], 'readwrite');
	const store = tx.objectStore(NOTE_DOCUMENT_QUEUE_STORE);
	for (const row of rows) {
		store.put(row);
	}
	await transactionToPromise(tx);
}

async function updateQueuedRow(id: string, updater: (current: QueuedNoteDocumentRow) => QueuedNoteDocumentRow | null): Promise<void> {
	const db = await openDb();
	const tx = db.transaction([NOTE_DOCUMENT_QUEUE_STORE], 'readwrite');
	const store = tx.objectStore(NOTE_DOCUMENT_QUEUE_STORE);
	const current = (await requestToPromise(store.get(id))) as QueuedNoteDocumentRow | undefined;
	if (!current) {
		await transactionToPromise(tx);
		return;
	}
	const next = updater(current);
	if (next) store.put(next);
	else store.delete(id);
	await transactionToPromise(tx);
}

async function readAllDeleteRows(userId: string): Promise<QueuedNoteDocumentDeleteRow[]> {
	if (!userId) return [];
	try {
		const db = await openDb();
		const tx = db.transaction([NOTE_DOCUMENT_DELETE_QUEUE_STORE], 'readonly');
		const rows = (await requestToPromise(
			tx.objectStore(NOTE_DOCUMENT_DELETE_QUEUE_STORE).index('userId').getAll(userId)
		)) as QueuedNoteDocumentDeleteRow[];
		await transactionToPromise(tx);
		return Array.isArray(rows) ? rows.sort((left, right) => left.createdAt.localeCompare(right.createdAt)) : [];
	} catch {
		return [];
	}
}

async function writeDeleteRows(rows: readonly QueuedNoteDocumentDeleteRow[]): Promise<void> {
	if (rows.length === 0) return;
	const db = await openDb();
	const tx = db.transaction([NOTE_DOCUMENT_DELETE_QUEUE_STORE], 'readwrite');
	const store = tx.objectStore(NOTE_DOCUMENT_DELETE_QUEUE_STORE);
	for (const row of rows) {
		store.put(row);
	}
	await transactionToPromise(tx);
}

async function removeDeleteRow(documentId: string): Promise<void> {
	const db = await openDb();
	const tx = db.transaction([NOTE_DOCUMENT_DELETE_QUEUE_STORE], 'readwrite');
	tx.objectStore(NOTE_DOCUMENT_DELETE_QUEUE_STORE).delete(documentId);
	await transactionToPromise(tx);
}

export async function deleteQueuedNoteDocument(documentId: string): Promise<void> {
	if (!documentId) return;
	let docId = '';
	try {
		await updateQueuedRow(documentId, (current) => {
			docId = current.docId;
			return null;
		});
		revokeObjectUrl(documentId);
		if (docId) {
			const remaining = (queuedCache.get(docId) || []).filter((document) => document.id !== documentId);
			queuedCache.set(docId, remaining);
			emitNoteDocumentsChanged(docId);
		}
	} catch {
		// ignore
	}
}

export function getNoteDocumentsChangedEventName(): string {
	return NOTE_DOCUMENT_CHANGED_EVENT;
}

export function emitNoteDocumentsChanged(docId: string): void {
	if (!docId || typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
	window.dispatchEvent(new CustomEvent(NOTE_DOCUMENT_CHANGED_EVENT, { detail: { docId } }));
}

/**
 * The server's own record for a document it has just changed (a rename), written over this
 * device's copy in memory and in IndexedDB. Same reason as applyServerNoteImage: a list fetch
 * already in flight when the rename was confirmed was answered before it, and landing afterwards
 * it put the old name back until the app restarted. The rename queue lets any such fetch settle,
 * then calls this.
 */
export async function applyServerNoteDocument(record: NoteDocumentRecord): Promise<void> {
	const docId = record.docId;
	if (!docId) return;
	if (!remoteCache.has(docId)) await readStoredRemoteNoteDocuments(docId);
	const current = remoteCache.get(docId) || [];
	if (!current.some((document) => document.id === record.id)) return;
	const next = current.map((document) => (document.id === record.id ? { ...document, ...record } : document));
	await writeStoredRemoteDocuments(docId, next, { emitChange: false });
}

/** Everything the UI should show for a note right now: server list minus pending deletes, plus queued uploads. */
export function getCachedNoteDocuments(docId: string): readonly NoteDocumentRecord[] {
	return mergeDocuments(docId);
}

export function getCachedRemoteNoteDocuments(docId: string): readonly NoteDocumentRecord[] {
	return getCachedNoteDocuments(docId);
}

/** True once this note's server list is in memory (fetched or read from IndexedDB) this session. */
export function hasCachedRemoteNoteDocuments(docId: string): boolean {
	return remoteCache.has(docId);
}

/**
 * True when this device actually has the note's server list, even an empty one. False while the
 * cached list is only a stand-in because nothing ever stored or fetched it, which is when a count
 * from somewhere else (the note digest, the render snapshot) knows better than this cache does.
 */
export function knowsRemoteNoteDocuments(docId: string): boolean {
	return remoteCache.has(docId) && !remoteListNeverStored.has(docId);
}

export async function readStoredRemoteNoteDocuments(docId: string): Promise<readonly NoteDocumentRecord[]> {
	if (!docId) return [];
	try {
		const db = await openDb();
		const tx = db.transaction([NOTE_DOCUMENT_CACHE_STORE], 'readonly');
		const row = (await requestToPromise(tx.objectStore(NOTE_DOCUMENT_CACHE_STORE).get(docId))) as { docId: string; documents: NoteDocumentRecord[] } | undefined;
		await transactionToPromise(tx);
		const documents = Array.isArray(row?.documents) ? row.documents : [];
		if (!row && !remoteCache.has(docId)) remoteListNeverStored.add(docId);
		remoteCache.set(docId, documents);
		// Offline search reads this: it should find a document by the name it was just given.
		return hasPendingAttachmentNames() ? documents.map(withPendingName) : documents;
	} catch {
		return remoteCache.get(docId) || [];
	}
}

export async function readQueuedNoteDocuments(userId: string, docId: string): Promise<readonly NoteDocumentRecord[]> {
	if (!userId || !docId) return queuedCache.get(docId) || [];
	try {
		const db = await openDb();
		const tx = db.transaction([NOTE_DOCUMENT_QUEUE_STORE], 'readonly');
		const rows = (await requestToPromise(tx.objectStore(NOTE_DOCUMENT_QUEUE_STORE).index('userId_docId').getAll([userId, docId]))) as QueuedNoteDocumentRow[];
		await transactionToPromise(tx);
		const documents = Array.isArray(rows)
			? rows.sort((left, right) => left.createdAt.localeCompare(right.createdAt)).map(toQueuedDocumentRecord)
			: [];
		queuedCache.set(docId, documents);
		return documents;
	} catch {
		return queuedCache.get(docId) || [];
	}
}

/** Loads this user's queued deletes for a note into memory so the merged view hides them. */
export async function readQueuedNoteDocumentDeletions(userId: string, docId: string): Promise<readonly string[]> {
	if (!userId || !docId) return Array.from(pendingDeleteIds.get(docId) || []);
	const rows = (await readAllDeleteRows(userId)).filter((row) => row.docId === docId);
	const ids = rows.map((row) => row.id);
	pendingDeleteIds.set(docId, new Set(ids));
	return ids;
}

export async function moveLocalNoteDocuments(sourceDocId: string, targetDocId: string, userId?: string | null): Promise<void> {
	const source = String(sourceDocId || '').trim();
	const target = String(targetDocId || '').trim();
	const normalizedUserId = String(userId || '').trim();
	if (!source || !target || source === target) return;
	recentMoveTargets.set(target, Date.now());

	try {
		// Move the cached list, the stored file copies, and both queues together so
		// documents (and anything waiting to sync) survive a workspace move offline.
		const [sourceRemoteDocuments, sourceRemoteAssetRows] = await Promise.all([
			readStoredRemoteNoteDocuments(source),
			readRemoteAssetRowsByDoc(source),
		]);
		if (sourceRemoteDocuments.length > 0) {
			await writeStoredRemoteDocuments(
				target,
				mergeNoteDocumentCache([
					...(await readStoredRemoteNoteDocuments(target)),
					...sourceRemoteDocuments.map((document) => rewriteNoteDocumentDocId(document, target)),
				]),
				{ emitChange: false }
			);
		}
		await writeStoredRemoteDocuments(source, [], { emitChange: false });
		if (sourceRemoteAssetRows.length > 0) {
			await upsertRemoteAssetRows(sourceRemoteAssetRows.map((row) => ({
				...row,
				docId: target,
				document: row.document ? rewriteNoteDocumentDocId(row.document, target) : null,
			})));
		}

		if (normalizedUserId) {
			const queuedRows = await readAllQueuedRows(normalizedUserId);
			const sourceQueuedRows = queuedRows.filter((row) => row.docId === source);
			if (sourceQueuedRows.length > 0) {
				await writeQueuedRows(sourceQueuedRows.map((row) => ({
					...row,
					docId: target,
					updatedAt: nowIso(),
				})));
			}
			const deleteRows = await readAllDeleteRows(normalizedUserId);
			const sourceDeleteRows = deleteRows.filter((row) => row.docId === source);
			if (sourceDeleteRows.length > 0) {
				await writeDeleteRows(sourceDeleteRows.map((row) => ({ ...row, docId: target })));
			}
		}
	} catch {
		// Best effort only; later remote refresh can repopulate document caches.
	}

	// Update the live caches after the IndexedDB move so open panels do not keep
	// pointing at the source doc after the workspace switch completes.
	const movedRemoteCache = (remoteCache.get(source) || []).map((document) => rewriteNoteDocumentDocId(document, target));
	const movedQueuedCache = (queuedCache.get(source) || []).map((document) => rewriteNoteDocumentDocId(document, target));
	const targetRemoteCache = remoteCache.get(target) || [];
	const targetQueuedCache = queuedCache.get(target) || [];
	if (movedRemoteCache.length > 0 || targetRemoteCache.length > 0) {
		remoteCache.set(target, mergeNoteDocumentCache([...targetRemoteCache, ...movedRemoteCache]));
		remoteListNeverStored.delete(target);
	}
	if (movedQueuedCache.length > 0 || targetQueuedCache.length > 0) {
		queuedCache.set(target, mergeNoteDocumentCache([...targetQueuedCache, ...movedQueuedCache]));
	}
	const movedDeletes = pendingDeleteIds.get(source);
	if (movedDeletes && movedDeletes.size > 0) {
		pendingDeleteIds.set(target, new Set([...(pendingDeleteIds.get(target) || []), ...movedDeletes]));
	}
	remoteCache.delete(source);
	remoteListNeverStored.delete(source);
	queuedCache.delete(source);
	pendingDeleteIds.delete(source);
	emitNoteDocumentsChanged(source);
	emitNoteDocumentsChanged(target);
}

export async function readQueuedNoteDocumentBlob(documentId: string): Promise<Blob | null> {
	if (!documentId) return null;
	try {
		const db = await openDb();
		const tx = db.transaction([NOTE_DOCUMENT_QUEUE_STORE], 'readonly');
		const row = (await requestToPromise(tx.objectStore(NOTE_DOCUMENT_QUEUE_STORE).get(documentId))) as QueuedNoteDocumentRow | undefined;
		await transactionToPromise(tx);
		return row?.blob || null;
	} catch {
		return null;
	}
}

export async function readStoredRemoteNoteDocumentBlob(documentId: string): Promise<Blob | null> {
	const row = await readRemoteAssetRow(documentId);
	return row?.blob || null;
}

/** The document's file from this device if we have it, otherwise fetched (and kept). Null when offline and not stored. */
export async function resolveNoteDocumentBlob(document: NoteDocumentRecord): Promise<Blob | null> {
	if (!document || !document.id) return null;
	if (document.isLocal) return readQueuedNoteDocumentBlob(document.id);
	// An older version: fetch it for this look and keep nothing. The stored copy belongs to the
	// latest version, and overwriting it would take the current file away from an offline device.
	if (document.isOlderVersion) return fetchBlob(document.originalUrl);
	const cachedRow = await readRemoteAssetRow(document.id);
	if (cachedRow?.blob && cachedRow.originalUrl === document.originalUrl) return cachedRow.blob;
	const blob = await fetchBlob(document.originalUrl);
	if (!blob) return null;
	const keepView = Boolean(cachedRow?.viewBlob) && cachedRow?.viewPdfUrl === (document.viewPdfUrl || null);
	await upsertRemoteAssetRows([
		{
			id: document.id,
			docId: document.docId,
			document,
			blob,
			originalUrl: document.originalUrl,
			viewBlob: keepView ? cachedRow?.viewBlob ?? null : null,
			viewPdfUrl: document.viewPdfUrl || null,
			createdAt: document.createdAt,
			updatedAt: document.updatedAt,
		},
	]).catch(() => undefined);
	return blob;
}

/** What the PDF viewer shows: the file itself for a PDF, the server-made copy for an office file. */
export async function resolveNoteDocumentViewBlob(document: NoteDocumentRecord): Promise<Blob | null> {
	if (!document || !document.id) return null;
	const isPdf = (document.fileExtension || getNoteDocumentExtension(document.fileName, document.mimeType)) === 'pdf';
	if (isPdf || document.isLocal || !document.viewPdfUrl) return resolveNoteDocumentBlob(document);
	if (document.isOlderVersion) return fetchBlob(document.viewPdfUrl);
	const cachedRow = await readRemoteAssetRow(document.id);
	if (cachedRow?.viewBlob && cachedRow.viewPdfUrl === document.viewPdfUrl) return cachedRow.viewBlob;
	const viewBlob = await fetchBlob(document.viewPdfUrl);
	if (!viewBlob) return null;
	await upsertRemoteAssetRows([
		{
			id: document.id,
			docId: document.docId,
			document,
			blob: cachedRow && cachedRow.originalUrl === document.originalUrl ? cachedRow.blob : null,
			originalUrl: document.originalUrl,
			viewBlob,
			viewPdfUrl: document.viewPdfUrl,
			createdAt: cachedRow?.createdAt || document.createdAt,
			updatedAt: document.updatedAt,
		},
	]).catch(() => undefined);
	return viewBlob;
}

export async function queueNoteDocumentsForUpload(args: {
	userId: string;
	docId: string;
	files: readonly File[];
}): Promise<readonly NoteDocumentRecord[]> {
	const userId = String(args.userId || '').trim();
	const docId = String(args.docId || '').trim();
	if (!userId || !docId || !Array.isArray(args.files) || args.files.length === 0) return [];
	// Not for an encrypted workspace's note: kept here, it would upload unencrypted the moment it
	// could. Refused before anything is stored, so the caller can say why (encryptedWorkspaceSet.ts).
	refuseIfEncryptedDoc(docId);
	const createdAt = nowIso();
	const rows: QueuedNoteDocumentRow[] = args.files.map((file) => {
		const extension = getNoteDocumentExtension(file.name, file.type);
		const previewDataUrl = buildQueuedPreviewDataUrl(file.name, extension);
		return {
			id: createId('note-document'),
			userId,
			docId,
			fileName: file.name || 'document',
			mimeType: file.type || 'application/octet-stream',
			byteSize: file.size,
			blob: file,
			previewDataUrl,
			thumbnailDataUrl: previewDataUrl,
			createdAt,
			updatedAt: createdAt,
			syncStatus: 'pending',
			lastError: null,
		};
	});
	await writeQueuedRows(rows);
	const queuedDocuments = rows.map(toQueuedDocumentRecord);
	queuedCache.set(docId, [...(queuedCache.get(docId) || []), ...queuedDocuments]);
	emitNoteDocumentsChanged(docId);
	void requestPwaBackgroundSync();
	// Not awaited: the rows are already safe in IndexedDB and on screen. Waiting here would
	// hold the caller until a big upload finishes.
	void scheduleQueuedNoteDocumentFlush(userId);
	return queuedDocuments;
}

/** Deletes a document everywhere. Works offline: it disappears now and the delete replays on reconnect. */
export async function queueNoteDocumentDeletion(args: { userId: string; document: NoteDocumentRecord }): Promise<void> {
	const userId = String(args.userId || '').trim();
	const document = args.document;
	if (!userId || !document?.id) return;
	if (document.isLocal) {
		// Never reached the server, so there's nothing to delete there.
		await deleteQueuedNoteDocument(document.id);
		return;
	}
	const docId = document.docId;
	await writeDeleteRows([{ id: document.id, userId, docId, createdAt: nowIso() }]);
	const deleting = pendingDeleteIds.get(docId) || new Set<string>();
	deleting.add(document.id);
	pendingDeleteIds.set(docId, deleting);
	await deleteRemoteAssetRows([document.id]).catch(() => undefined);
	emitNoteDocumentsChanged(docId);
	void requestPwaBackgroundSync();
	void scheduleQueuedNoteDocumentFlush(userId);
}

/** Puts a failed upload back in line. */
export async function retryQueuedNoteDocument(userId: string, documentId: string): Promise<void> {
	if (!userId || !documentId) return;
	let docId = '';
	await updateQueuedRow(documentId, (current) => {
		docId = current.docId;
		return { ...current, syncStatus: 'pending', lastError: null, permanentFailure: false, updatedAt: nowIso() };
	});
	if (docId) {
		await readQueuedNoteDocuments(userId, docId);
		emitNoteDocumentsChanged(docId);
	}
	void scheduleQueuedNoteDocumentFlush(userId);
}

export async function refreshRemoteNoteDocuments(
	docId: string,
	options: { userId?: string | null; force?: boolean } = {}
): Promise<readonly NoteDocumentRecord[]> {
	if (!docId) return [];
	const userId = String(options.userId || '');
	if (isOffline()) {
		// When offline, explicitly rehydrate from caches instead of returning an empty list.
		// That keeps document panels useful after refreshes or reconnect failures.
		const [storedRemote, storedQueued] = await Promise.all([
			readStoredRemoteNoteDocuments(docId),
			userId ? readQueuedNoteDocuments(userId, docId) : Promise.resolve(queuedCache.get(docId) || []),
			userId ? readQueuedNoteDocumentDeletions(userId, docId) : Promise.resolve([]),
		]);
		remoteCache.set(docId, storedRemote);
		queuedCache.set(docId, storedQueued);
		return mergeDocuments(docId);
	}
	const pending = pendingRefreshes.get(docId);
	if (pending) return pending;
	const request = (async () => {
		try {
			const response = await listNoteDocuments(docId);
			return await applyListedRemoteNoteDocuments(docId, response.documents, { userId, force: options.force });
		} finally {
			pendingRefreshes.delete(docId);
		}
	})();
	pendingRefreshes.set(docId, request);
	return request;
}

/** What the server just said this note's documents are, minding a move still settling, then stored. */
async function applyListedRemoteNoteDocuments(
	docId: string,
	documents: readonly NoteDocumentRecord[],
	options: { userId: string; force?: boolean },
): Promise<readonly NoteDocumentRecord[]> {
	const existingRemoteDocuments = remoteCache.get(docId) || await readStoredRemoteNoteDocuments(docId);
	const movedAt = recentMoveTargets.get(docId) || 0;
	const insideMoveGrace = Date.now() - movedAt < MOVE_EMPTY_LIST_GRACE_MS;
	if (!options.force && insideMoveGrace && documents.length === 0 && existingRemoteDocuments.length > 0) {
		remoteCache.set(docId, existingRemoteDocuments);
	} else {
		await writeStoredRemoteDocuments(docId, [...documents], { emitChange: false });
		void syncRemoteNoteDocumentAssetRows(docId, [...documents], { emitChange: false });
	}
	if (options.userId) {
		await Promise.all([
			readQueuedNoteDocuments(options.userId, docId),
			readQueuedNoteDocumentDeletions(options.userId, docId),
		]);
	}
	return mergeDocuments(docId);
}

/**
 * refreshRemoteNoteDocuments for many notes: one request per 200 notes instead of one per note.
 * The Documents gallery uses it. Same contract as refreshRemoteNoteImagesMany: resolves to the
 * notes it managed to ask about, a failed or refused note keeps what it had, throws only when
 * every request failed, and falls back to per-note requests against a server without the route.
 */
export async function refreshRemoteNoteDocumentsMany(
	docIds: readonly string[],
	options: { userId?: string | null; onChunk?: (results: ReadonlyMap<string, readonly NoteDocumentRecord[]>) => void } = {},
): Promise<Map<string, readonly NoteDocumentRecord[]>> {
	const results = new Map<string, readonly NoteDocumentRecord[]>();
	const userId = String(options.userId || '');
	const wanted = Array.from(new Set(docIds.map((id) => String(id || '').trim()).filter(Boolean)));
	if (wanted.length === 0 || isOffline()) return results;

	let failedChunks = 0;
	let lastError: unknown = null;
	let chunkCount = 0;
	for (let start = 0; start < wanted.length; start += NOTE_DOCUMENT_LIST_MANY_MAX_DOCS) {
		const chunk = wanted.slice(start, start + NOTE_DOCUMENT_LIST_MANY_MAX_DOCS);
		chunkCount += 1;
		const chunkResults = new Map<string, readonly NoteDocumentRecord[]>();
		const oneByOneFallback = async (): Promise<Map<string, readonly NoteDocumentRecord[]>> => {
			for (let one = 0; one < wanted.length; one += 6) {
				const oneByOne = new Map<string, readonly NoteDocumentRecord[]>();
				await Promise.all(wanted.slice(one, one + 6).map(async (docId) => {
					try {
						const documents = await refreshRemoteNoteDocuments(docId, { userId });
						oneByOne.set(docId, documents);
						results.set(docId, documents);
					} catch {
						// Keep what this note had.
					}
				}));
				options.onChunk?.(oneByOne);
			}
			return results;
		};
		let response: Awaited<ReturnType<typeof listNoteDocumentsForDocs>>;
		try {
			response = await listNoteDocumentsForDocs(chunk);
		} catch (error) {
			if (error instanceof NoteDocumentApiError && error.status === 404) return oneByOneFallback();
			failedChunks += 1;
			lastError = error;
			continue;
		}
		// An older server answers this POST with index.html and a 200, not a 404. See the image twin.
		if (!response || typeof response !== 'object' || !response.documentsByDocId || typeof response.documentsByDocId !== 'object') {
			return oneByOneFallback();
		}
		const byDocId = response.documentsByDocId;
		await Promise.all(chunk.map(async (docId) => {
			// A refused note is left exactly as it was, which is what a 403 from the single
			// route amounts to for its callers too.
			if (!Array.isArray(byDocId[docId])) return;
			try {
				const documents = await applyListedRemoteNoteDocuments(docId, byDocId[docId], { userId });
				chunkResults.set(docId, documents);
				results.set(docId, documents);
			} catch {
				// Keep what this note had.
			}
		}));
		options.onChunk?.(chunkResults);
	}
	if (chunkCount > 0 && failedChunks === chunkCount) throw lastError;
	return results;
}

// Mirrors NOTE_LIST_MANY_MAX_DOCS in noteMediaApi; the server's limit is the same for both lists.
const NOTE_DOCUMENT_LIST_MANY_MAX_DOCS = 200;

export async function scheduleQueuedNoteDocumentFlush(userId: string): Promise<void> {
	if (!userId) return;
	if (pendingFlushes.has(userId)) {
		await pendingFlushes.get(userId);
		return;
	}
	const existingTimer = flushTimers.get(userId);
	if (existingTimer) {
		window.clearTimeout(existingTimer);
	}
	await new Promise<void>((resolve) => {
		const timer = window.setTimeout(() => {
			flushTimers.delete(userId);
			resolve();
		}, 200);
		flushTimers.set(userId, timer);
	});
	await flushQueuedNoteDocuments(userId);
}

function errorStatus(error: unknown): number {
	return error instanceof NoteDocumentApiError ? error.status : 0;
}

export async function flushQueuedNoteDocuments(userId: string): Promise<void> {
	if (!userId || isOffline()) return;
	if (pendingFlushes.has(userId)) {
		await pendingFlushes.get(userId);
		return;
	}
	const work = (async () => {
		// Deletes first: if someone deleted a document and then uploaded a replacement
		// while offline, the note should never briefly end up with both.
		for (const row of await readAllDeleteRows(userId)) {
			if (isOffline()) return;
			try {
				await deleteNoteDocument(row.id);
			} catch (error) {
				const status = errorStatus(error);
				// No status = the network, not the server. Stop and try again next flush.
				if (!status) return;
				// 404: already gone. 403: this user can't delete it any more (lost edit
				// access), so drop the request and let the next refresh show the truth.
				// Anything else (a 500): leave it queued for the next flush.
				if (status !== 404 && status !== 403) continue;
			}
			await removeDeleteRow(row.id).catch(() => undefined);
			pendingDeleteIds.get(row.docId)?.delete(row.id);
			const remaining = (remoteCache.get(row.docId) || []).filter((document) => document.id !== row.id);
			await writeStoredRemoteDocuments(row.docId, remaining, { emitChange: false });
			emitNoteDocumentsChanged(row.docId);
		}

		// Uploads oldest-first so attachment order matches the order the user added them,
		// even if they queued several while offline. Rejected-for-good rows sit out until
		// the user retries or removes them.
		const rows = (await readAllQueuedRows(userId)).filter((row) => row.permanentFailure !== true);
		for (const row of rows) {
			if (isOffline()) return;
			try {
				const file = new File([row.blob], row.fileName || 'document', {
					type: row.mimeType || row.blob.type || 'application/octet-stream',
				});
				await uploadNoteDocuments(row.docId, [file]);
				await updateQueuedRow(row.id, () => null);
				revokeObjectUrl(row.id);
				queuedCache.set(row.docId, (queuedCache.get(row.docId) || []).filter((document) => document.id !== row.id));
				await refreshRemoteNoteDocuments(row.docId, { userId }).catch(() => undefined);
				emitNoteDocumentsChanged(row.docId);
			} catch (error) {
				const status = errorStatus(error);
				if (!status) {
					// Dropped connection or timeout mid-upload: it isn't the file's fault.
					// Leave it waiting and stop; the next flush picks it up.
					return;
				}
				// 400/409/413/415: the server looked at the file and said no (409 = that document is
				// already on the note). Retrying the same bytes forever would just burn data. 403/404
				// (e.g. the note isn't on the server yet) may sort itself out, so those keep retrying.
				const permanent = status === 400 || status === 409 || status === 413 || status === 415;
				await updateQueuedRow(row.id, (current) => ({
					...current,
					updatedAt: nowIso(),
					syncStatus: 'failed',
					lastError: error instanceof Error ? error.message : 'Upload failed',
					permanentFailure: permanent,
				})).catch(() => undefined);
				await readQueuedNoteDocuments(userId, row.docId);
				emitNoteDocumentsChanged(row.docId);
			}
		}
	})();
	pendingFlushes.set(userId, work);
	try {
		await work;
	} finally {
		pendingFlushes.delete(userId);
	}
}

/** True when this user has uploads or deletes that haven't reached the server yet. */
export async function hasQueuedNoteDocumentWork(userId: string): Promise<boolean> {
	if (!userId) return false;
	const [uploads, deletes] = await Promise.all([readAllQueuedRows(userId), readAllDeleteRows(userId)]);
	// A file the server already rejected for good is never going to send, so it doesn't count.
	return uploads.some((row) => row.permanentFailure !== true) || deletes.length > 0;
}

// ── Every document on every device (plan D3) ──────────────────────────────────
//
// The per-note refresh above only saves files for notes something has listed on this device.
// This goes the rest of the way: one request asks the server for every document the user can
// see (all their workspaces plus notes shared with them), each note's cached list is brought
// up to date, and the files download one at a time in the background. A brand-new device can
// then go offline without having opened a thing and still open every document.

export type NoteDocumentStorageMode = 'all' | 'opened';

export type NoteDocumentBackgroundSyncStatus = {
	phase: 'idle' | 'checking' | 'downloading' | 'done' | 'offline' | 'storage-full' | 'error';
	/** Documents the server says this user can see. */
	total: number;
	/** How many of those already have their file on this device. */
	saved: number;
	/** Files the server wouldn't hand over (deleted in the meantime, access gone). */
	failed: number;
};

export type NoteDocumentStorageUsage = {
	savedBytes: number;
	savedCount: number;
	/** Offline uploads still waiting to send. Clear never touches these. */
	waitingBytes: number;
	waitingCount: number;
};

const STORAGE_MODE_KEY_PREFIX = 'freemannotes.documentStorageMode.v1:';
const BACKGROUND_SYNC_MIN_INTERVAL_MS = 60_000;
const BACKGROUND_SYNC_RETRY_MS = 15_000;
const BACKGROUND_SYNC_REQUEST_DEBOUNCE_MS = 5_000;
// A document uploaded while the manifest was being built isn't in it. Anything created this
// close to (or after) the server's timestamp is left alone instead of pruned as "gone".
const MANIFEST_PRUNE_SKEW_MS = 30_000;

let backgroundSyncUserId: string | null = null;
// Bumped by sign-out, Clear and switching accounts. A download loop that sees a different
// value stops at the next file instead of writing into storage that was just emptied.
let backgroundSyncGeneration = 0;
let backgroundSyncInFlight: Promise<void> | null = null;
let backgroundSyncLastAttemptAt = 0;
let backgroundSyncLastSucceeded = false;
let backgroundSyncRequestTimer: number | null = null;
let storagePersistRequested = false;
let backgroundSyncStatus: NoteDocumentBackgroundSyncStatus = { phase: 'idle', total: 0, saved: 0, failed: 0 };
const backgroundSyncListeners = new Set<() => void>();

function setBackgroundSyncStatus(next: NoteDocumentBackgroundSyncStatus): void {
	backgroundSyncStatus = next;
	for (const listener of backgroundSyncListeners) listener();
}

export function subscribeNoteDocumentBackgroundSync(listener: () => void): () => void {
	backgroundSyncListeners.add(listener);
	return () => {
		backgroundSyncListeners.delete(listener);
	};
}

export function getNoteDocumentBackgroundSyncStatus(): NoteDocumentBackgroundSyncStatus {
	return backgroundSyncStatus;
}

/** Per device and per login. Defaults to keeping everything, which is the whole point of D3. */
export function readNoteDocumentStorageMode(userId: string | null | undefined): NoteDocumentStorageMode {
	if (!userId || typeof window === 'undefined') return 'all';
	try {
		return window.localStorage.getItem(`${STORAGE_MODE_KEY_PREFIX}${userId}`) === 'opened' ? 'opened' : 'all';
	} catch {
		return 'all';
	}
}

export function writeNoteDocumentStorageMode(userId: string, mode: NoteDocumentStorageMode): void {
	if (!userId || typeof window === 'undefined') return;
	try {
		window.localStorage.setItem(`${STORAGE_MODE_KEY_PREFIX}${userId}`, mode);
	} catch {
		// Private browsing with storage blocked: the default ('all') stands.
	}
	if (mode === 'all' && userId === backgroundSyncUserId) void syncAllNoteDocuments(userId, { force: true });
}

function isQuotaError(error: unknown): boolean {
	const name = (error as { name?: string } | null)?.name;
	return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED';
}

/** Walks every row of a store with a cursor, optionally deleting as it goes. */
async function forEachStoredRow<T>(storeName: string, visit: (row: T) => 'delete' | void, mode: IDBTransactionMode = 'readonly'): Promise<void> {
	const db = await openDb();
	const tx = db.transaction([storeName], mode);
	await new Promise<void>((resolve, reject) => {
		const request = tx.objectStore(storeName).openCursor();
		request.onsuccess = () => {
			const cursor = request.result;
			if (!cursor) {
				resolve();
				return;
			}
			if (visit(cursor.value as T) === 'delete') cursor.delete();
			cursor.continue();
		};
		request.onerror = () => reject(request.error || new Error('IndexedDB cursor failed'));
	});
	await transactionToPromise(tx);
}

async function clearStores(storeNames: readonly string[]): Promise<void> {
	const db = await openDb();
	const tx = db.transaction([...storeNames], 'readwrite');
	for (const storeName of storeNames) tx.objectStore(storeName).clear();
	await transactionToPromise(tx);
}

async function readAllCachedListDocIds(): Promise<string[]> {
	try {
		const db = await openDb();
		const tx = db.transaction([NOTE_DOCUMENT_CACHE_STORE], 'readonly');
		const keys = (await requestToPromise(tx.objectStore(NOTE_DOCUMENT_CACHE_STORE).getAllKeys())) as IDBValidKey[];
		await transactionToPromise(tx);
		return keys.map((key) => String(key));
	} catch {
		return [];
	}
}

function listSignature(documents: readonly NoteDocumentRecord[]): string {
	return documents
		.map((document) => `${document.id}@${document.latestVersionId ?? document.originalUrl}:${document.fileName}:${document.conversionStatus ?? ''}`)
		.sort()
		.join('|');
}

/** Brings every note's cached document list in line with the manifest, so lists work offline too. */
async function reconcileListsWithManifest(documents: readonly NoteDocumentManifestEntry[], pruneCutoffMs: number): Promise<void> {
	const byDocId = new Map<string, NoteDocumentManifestEntry[]>();
	for (const document of documents) {
		const list = byDocId.get(document.docId);
		if (list) list.push(document);
		else byDocId.set(document.docId, [document]);
	}
	const docIds = new Set<string>([...byDocId.keys(), ...(await readAllCachedListDocIds())]);
	for (const docId of docIds) {
		// A note that just moved workspaces can briefly look empty server-side; same grace as refreshRemoteNoteDocuments.
		if (Date.now() - (recentMoveTargets.get(docId) || 0) < MOVE_EMPTY_LIST_GRACE_MS) continue;
		const existing = remoteCache.get(docId) ?? await readStoredRemoteNoteDocuments(docId);
		const existingById = new Map(existing.map((document) => [document.id, document]));
		const fromServer = (byDocId.get(docId) || []).map((entry): NoteDocumentRecord => {
			const cached = existingById.get(entry.id);
			// The manifest leaves the extracted text out. Keep what the per-note list already had
			// for this same version rather than blanking it.
			const ocrText = cached && cached.latestVersionId === entry.latestVersionId ? cached.ocrText : '';
			return { ...entry, ocrText };
		});
		const serverIds = new Set(fromServer.map((document) => document.id));
		const tooNewToJudge = existing.filter((document) => !serverIds.has(document.id) && (Date.parse(document.createdAt) || 0) > pruneCutoffMs);
		const next = [...fromServer, ...tooNewToJudge].sort((left, right) => left.createdAt.localeCompare(right.createdAt));
		if (listSignature(next) === listSignature(existing)) continue;
		await writeStoredRemoteDocuments(docId, next);
	}
}

/** Deleted documents, and ones this user can no longer see, shouldn't leave their files behind. */
async function pruneSavedFilesNotInManifest(documents: readonly NoteDocumentManifestEntry[], pruneCutoffMs: number): Promise<void> {
	const keep = new Set(documents.map((document) => document.id));
	try {
		await forEachStoredRow<StoredRemoteNoteDocumentAssetRow>(NOTE_DOCUMENT_REMOTE_ASSET_STORE, (row) => {
			if (keep.has(row.id)) return;
			const createdAt = Date.parse(row.document?.createdAt || row.createdAt) || 0;
			return createdAt <= pruneCutoffMs ? 'delete' : undefined;
		}, 'readwrite');
	} catch {
		// The next run tries again.
	}
}

type SavedFileState = { originalUrl: string | null; viewPdfUrl: string | null };

async function readSavedFiles(): Promise<Map<string, SavedFileState>> {
	const saved = new Map<string, SavedFileState>();
	try {
		await forEachStoredRow<StoredRemoteNoteDocumentAssetRow>(NOTE_DOCUMENT_REMOTE_ASSET_STORE, (row) => {
			saved.set(row.id, {
				originalUrl: row.blob ? row.originalUrl : null,
				viewPdfUrl: row.viewBlob ? row.viewPdfUrl ?? null : null,
			});
		});
	} catch {
		// Treat as nothing saved; downloads just check again.
	}
	return saved;
}

async function fetchFileForBackgroundSync(url: string): Promise<{ blob: Blob } | { error: 'network' | 'refused' }> {
	try {
		const response = await fetch(url, { credentials: 'include' });
		if (!response.ok) return { error: 'refused' };
		return { blob: await response.blob() };
	} catch {
		return { error: 'network' };
	}
}

async function downloadManifestFiles(userId: string, documents: readonly NoteDocumentManifestEntry[], stillCurrent: () => boolean): Promise<void> {
	const total = documents.length;
	const savedFiles = await readSavedFiles();
	// Saved means the original and, for a converted office file, its PDF copy too.
	const isSaved = (document: NoteDocumentManifestEntry): boolean => {
		const state = savedFiles.get(document.id);
		return Boolean(state && state.originalUrl === document.originalUrl && (!document.viewPdfUrl || state.viewPdfUrl === document.viewPdfUrl));
	};
	let saved = documents.filter(isSaved).length;
	let failed = 0;
	if (readNoteDocumentStorageMode(userId) !== 'all') {
		setBackgroundSyncStatus({ phase: 'done', total, saved, failed });
		return;
	}
	// Ask the browser not to quietly evict all this when the device runs low. Installed PWAs
	// usually get it without a prompt; if it's refused, files just may need downloading again.
	if (!storagePersistRequested && total > 0 && typeof navigator !== 'undefined' && navigator.storage?.persist) {
		storagePersistRequested = true;
		void navigator.storage.persist().catch(() => false);
	}
	// Newest first: the thing someone just attached is the thing they're about to want.
	const newestFirst = documents
		.filter((document) => !isSaved(document))
		.sort((left, right) => (right.versionCreatedAt || right.updatedAt).localeCompare(left.versionCreatedAt || left.updatedAt));
	setBackgroundSyncStatus({ phase: newestFirst.length > 0 ? 'downloading' : 'done', total, saved, failed });
	for (const document of newestFirst) {
		if (!stillCurrent() || readNoteDocumentStorageMode(userId) !== 'all') return;
		if (pendingDeleteIds.get(document.docId)?.has(document.id)) continue;
		if (isOffline()) {
			backgroundSyncLastSucceeded = false;
			setBackgroundSyncStatus({ phase: 'offline', total, saved, failed });
			return;
		}
		const state = savedFiles.get(document.id);
		const wanted: Array<{ kind: 'original' | 'view'; url: string }> = [];
		if (state?.originalUrl !== document.originalUrl) wanted.push({ kind: 'original', url: document.originalUrl });
		if (document.viewPdfUrl && state?.viewPdfUrl !== document.viewPdfUrl) wanted.push({ kind: 'view', url: document.viewPdfUrl });
		const fetched: { original?: Blob; view?: Blob } = {};
		let refused = false;
		for (const item of wanted) {
			const result = await fetchFileForBackgroundSync(item.url);
			if (!stillCurrent()) return;
			if ('error' in result) {
				if (result.error === 'network') {
					// The connection dropped: stop and pick up from here next time, don't mark every
					// remaining file as failed.
					backgroundSyncLastSucceeded = false;
					setBackgroundSyncStatus({ phase: 'offline', total, saved, failed });
					return;
				}
				refused = true;
				break;
			}
			fetched[item.kind] = result.blob;
		}
		if (refused) {
			failed += 1;
			setBackgroundSyncStatus({ phase: 'downloading', total, saved, failed });
			continue;
		}
		try {
			const existing = await readRemoteAssetRow(document.id);
			await upsertRemoteAssetRows([{
				id: document.id,
				docId: document.docId,
				document: existing?.document ?? { ...document, ocrText: '' },
				blob: fetched.original ?? (existing?.originalUrl === document.originalUrl ? existing.blob : null),
				originalUrl: document.originalUrl,
				viewBlob: fetched.view ?? (existing?.viewBlob && existing.viewPdfUrl === (document.viewPdfUrl || null) ? existing.viewBlob : null),
				viewPdfUrl: document.viewPdfUrl || null,
				createdAt: existing?.createdAt || document.createdAt,
				updatedAt: document.updatedAt,
			}]);
		} catch (error) {
			if (isQuotaError(error)) {
				setBackgroundSyncStatus({ phase: 'storage-full', total, saved, failed });
				return;
			}
			failed += 1;
			continue;
		}
		saved += 1;
		setBackgroundSyncStatus({ phase: 'downloading', total, saved, failed });
	}
	setBackgroundSyncStatus({ phase: 'done', total, saved, failed });
}

async function runBackgroundSync(userId: string, generation: number): Promise<void> {
	const stillCurrent = (): boolean => generation === backgroundSyncGeneration && userId === backgroundSyncUserId;
	if (isOffline()) {
		backgroundSyncLastSucceeded = false;
		setBackgroundSyncStatus({ ...backgroundSyncStatus, phase: 'offline' });
		return;
	}
	setBackgroundSyncStatus({ ...backgroundSyncStatus, phase: 'checking' });
	let manifest: NoteDocumentManifestResponse;
	try {
		manifest = await fetchNoteDocumentManifest();
	} catch (error) {
		if (!stillCurrent()) return;
		backgroundSyncLastSucceeded = false;
		// A failed request is never "you have no documents". Treating it that way is exactly how
		// shared notes once vanished whenever a fetch fell over; nothing gets pruned here.
		setBackgroundSyncStatus({ ...backgroundSyncStatus, phase: errorStatus(error) ? 'error' : 'offline' });
		return;
	}
	if (!stillCurrent()) return;
	backgroundSyncLastSucceeded = true;
	const pruneCutoffMs = (Date.parse(manifest.generatedAt) || Date.now()) - MANIFEST_PRUNE_SKEW_MS;
	await reconcileListsWithManifest(manifest.documents, pruneCutoffMs);
	if (!stillCurrent()) return;
	await pruneSavedFilesNotInManifest(manifest.documents, pruneCutoffMs);
	if (!stillCurrent()) return;
	await downloadManifestFiles(userId, manifest.documents, stillCurrent);
}

/** Checks the server for documents and downloads what's missing. Throttled unless forced. */
export async function syncAllNoteDocuments(userId: string, options: { force?: boolean } = {}): Promise<void> {
	if (!userId || userId !== backgroundSyncUserId) return;
	if (backgroundSyncInFlight) {
		if (!options.force) return backgroundSyncInFlight;
		// Forced (Clear, back online, a document changed): let the current run notice it's stale, then go again.
		await backgroundSyncInFlight;
		if (backgroundSyncInFlight) return backgroundSyncInFlight;
		if (userId !== backgroundSyncUserId) return;
	}
	const now = Date.now();
	const minimumGap = backgroundSyncLastSucceeded ? BACKGROUND_SYNC_MIN_INTERVAL_MS : BACKGROUND_SYNC_RETRY_MS;
	if (!options.force && now - backgroundSyncLastAttemptAt < minimumGap) return;
	backgroundSyncLastAttemptAt = now;
	const work = runBackgroundSync(userId, backgroundSyncGeneration)
		.catch((error) => {
			console.error('[note-documents] background sync failed', error);
		})
		.finally(() => {
			backgroundSyncInFlight = null;
		});
	backgroundSyncInFlight = work;
	return work;
}

/** Something changed server-side (a metadata event): check again shortly, once per burst. */
export function requestNoteDocumentBackgroundSync(): void {
	const userId = backgroundSyncUserId;
	if (!userId || typeof window === 'undefined') return;
	if (backgroundSyncRequestTimer != null) window.clearTimeout(backgroundSyncRequestTimer);
	backgroundSyncRequestTimer = window.setTimeout(() => {
		backgroundSyncRequestTimer = null;
		void syncAllNoteDocuments(userId, { force: true });
	}, BACKGROUND_SYNC_REQUEST_DEBOUNCE_MS);
}

export function startNoteDocumentBackgroundSync(userId: string): void {
	if (!userId) return;
	if (backgroundSyncUserId !== userId) {
		backgroundSyncGeneration += 1;
		backgroundSyncLastAttemptAt = 0;
		backgroundSyncLastSucceeded = false;
	}
	backgroundSyncUserId = userId;
	void syncAllNoteDocuments(userId, { force: true });
}

export function stopNoteDocumentBackgroundSync(userId: string): void {
	if (backgroundSyncUserId !== userId) return;
	backgroundSyncGeneration += 1;
	backgroundSyncUserId = null;
	if (backgroundSyncRequestTimer != null && typeof window !== 'undefined') {
		window.clearTimeout(backgroundSyncRequestTimer);
		backgroundSyncRequestTimer = null;
	}
}

export async function readNoteDocumentStorageUsage(userId: string | null | undefined): Promise<NoteDocumentStorageUsage> {
	let savedBytes = 0;
	let savedCount = 0;
	try {
		// Blob sizes come from the stored record; none of the file contents are read.
		await forEachStoredRow<StoredRemoteNoteDocumentAssetRow>(NOTE_DOCUMENT_REMOTE_ASSET_STORE, (row) => {
			if (!row.blob && !row.viewBlob) return;
			savedBytes += (row.blob?.size || 0) + (row.viewBlob?.size || 0);
			savedCount += 1;
		});
	} catch {
		// Storage unavailable: report zero rather than failing the whole panel.
	}
	const waiting = userId ? (await readAllQueuedRows(userId)).filter((row) => row.permanentFailure !== true) : [];
	return {
		savedBytes,
		savedCount,
		waitingBytes: waiting.reduce((sum, row) => sum + (row.blob?.size || row.byteSize || 0), 0),
		waitingCount: waiting.length,
	};
}

/** Preferences → Clear: drops downloaded files only. Lists, unsent uploads and your notes stay. */
export async function clearSavedNoteDocumentFiles(): Promise<void> {
	backgroundSyncGeneration += 1;
	await clearStores([NOTE_DOCUMENT_REMOTE_ASSET_STORE]).catch(() => undefined);
	setBackgroundSyncStatus({ ...backgroundSyncStatus, phase: 'idle', saved: 0, failed: 0 });
	const userId = backgroundSyncUserId;
	if (userId) void syncAllNoteDocuments(userId, { force: true });
}

/**
 * Sign-out: nothing of this account's documents stays readable on the device. Downloaded
 * files and cached lists go. Unsent uploads and deletes stay, because they're tagged with
 * their user and only ever send when that same person signs back in.
 */
export async function clearNoteDocumentDeviceDataForLogout(): Promise<void> {
	backgroundSyncGeneration += 1;
	backgroundSyncUserId = null;
	backgroundSyncLastAttemptAt = 0;
	backgroundSyncLastSucceeded = false;
	if (backgroundSyncRequestTimer != null && typeof window !== 'undefined') {
		window.clearTimeout(backgroundSyncRequestTimer);
		backgroundSyncRequestTimer = null;
	}
	remoteCache.clear();
	remoteListNeverStored.clear();
	queuedCache.clear();
	pendingDeleteIds.clear();
	recentMoveTargets.clear();
	for (const id of Array.from(objectUrlCache.keys())) revokeObjectUrl(id);
	setBackgroundSyncStatus({ phase: 'idle', total: 0, saved: 0, failed: 0 });
	await clearStores([NOTE_DOCUMENT_REMOTE_ASSET_STORE, NOTE_DOCUMENT_CACHE_STORE]).catch(() => undefined);
}
