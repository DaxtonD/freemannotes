import { fetchWithTimeout } from './network';
import { refuseIfEncryptedDoc } from './e2ee/encryptedWorkspaceSet';

/** Carries the HTTP status so callers can tell "the server said no" from "the network fell over". */
export class NoteDocumentApiError extends Error {
	readonly status: number;
	constructor(message: string, status: number) {
		super(message);
		this.name = 'NoteDocumentApiError';
		this.status = status;
	}
}

async function fetchJson<T>(input: RequestInfo | URL, init: RequestInit = {}, options: { timeoutMs?: number } = {}): Promise<T> {
	// Small local wrapper so all document endpoints share cookie auth and error shaping.
	// Default timeout suits the list/delete reads; uploadNoteDocuments overrides it below
	// since a document upload legitimately needs longer than a "stalled connection" cutoff.
	const response = await fetchWithTimeout(input, {
		credentials: 'include',
		...init,
		timeoutMs: options.timeoutMs ?? 8000,
	});
	const contentType = String(response.headers.get('content-type') || '').toLowerCase();
	const body = contentType.includes('application/json') ? await response.json().catch(() => null) : null;
	if (!response.ok) {
		const message = body && typeof body.error === 'string' ? body.error : `Request failed (${response.status})`;
		throw new NoteDocumentApiError(message, response.status);
	}
	return body as T;
}

export type NoteDocumentConversionStatus = 'NOT_NEEDED' | 'PENDING' | 'COMPLETE' | 'FAILED';

/**
 * One document on a note, as the list endpoint returns it. The file fields
 * (fileName, byteSize, originalUrl, …) describe the latest version; older versions
 * come from their own endpoint in a later stage.
 */
export type NoteDocumentRecord = {
	id: string;
	docId: string;
	sourceWorkspaceId: string;
	sourceNoteId: string;
	versionCount?: number;
	latestVersionId?: string;
	latestVersionNumber?: number;
	uploadedByUserId?: string;
	versionCreatedAt?: string;
	conversionStatus?: NoteDocumentConversionStatus;
	viewPdfUrl?: string | null;
	/**
	 * The document's name, with its extension: what somebody renamed it to, or else the latest
	 * version's file name. Show and download this one.
	 */
	fileName: string;
	/** The latest version's file name as uploaded. Absent from records cached before renaming existed. */
	originalFileName?: string;
	/** The name it was renamed to, without an extension; null when it hasn't been. */
	displayName?: string | null;
	fileExtension: string;
	mimeType: string;
	byteSize: number;
	pageCount: number | null;
	previewWidth: number | null;
	previewHeight: number | null;
	thumbnailWidth: number | null;
	thumbnailHeight: number | null;
	ocrStatus: 'PENDING' | 'COMPLETE' | 'FAILED';
	ocrText: string;
	ocrError: string | null;
	/**
	 * Set only while a scanned PDF is actually being read (server/documentOcrQueue.js). Together
	 * these are what the "page 4 of 37, about 2 min left" label is built from — `ocrPagesTotal`
	 * counts the pages that need recognising, which on a mixed PDF is fewer than `pageCount`.
	 * `ocrStartedAt` is also what tells a queued document apart from one in progress, since both
	 * sit at ocrStatus PENDING.
	 */
	ocrPagesTotal?: number | null;
	ocrPagesDone?: number | null;
	ocrStartedAt?: string | null;
	createdAt: string;
	updatedAt: string;
	originalUrl: string;
	previewUrl: string;
	thumbnailUrl: string;
	isLocal?: boolean;
	syncStatus?: 'synced' | 'queued' | 'failed';
	lastSyncError?: string | null;
	/** The server rejected this upload outright (bad type, too big) — retrying won't help. */
	syncPermanentFailure?: boolean;
	/**
	 * A record built for an older version rather than the document's current one. Only the latest
	 * version is kept on the device (D3), so these are fetched when opened and never cached — saving
	 * one would overwrite the offline copy of the version everyone else is actually working on.
	 */
	isOlderVersion?: boolean;
};

export type NoteDocumentListResponse = {
	documents: NoteDocumentRecord[];
	count: number;
};

export async function listNoteDocuments(docId: string): Promise<NoteDocumentListResponse> {
	return fetchJson(`/api/note-documents?docId=${encodeURIComponent(docId)}`);
}

export type NoteDocumentListManyResponse = {
	/** Keyed by the docId as sent. A note with no documents maps to []. */
	documentsByDocId: Record<string, NoteDocumentRecord[]>;
	/** Same meaning as a 403 from listNoteDocuments: keep whatever you already have. */
	denied: string[];
};

/**
 * Documents for many notes in one round trip (at most 200). See server/attachmentListMany.js.
 * Longer timeout than a single list for the same reason as listNoteImagesForDocs: one request
 * carries hundreds, and nothing on screen waits for it.
 */
export async function listNoteDocumentsForDocs(docIds: readonly string[]): Promise<NoteDocumentListManyResponse> {
	return fetchJson('/api/note-documents/list-many', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ docIds }),
	}, { timeoutMs: 20_000 });
}

/**
 * Where each OCR'd line sits on a scanned page, as page fractions `[left, top, width, height]`.
 * A scanned page has no pdf.js text layer, so this is the only thing find-in-document can turn
 * a match into a highlight box with. Fetched on its own, never as part of a document list: on a
 * long scan it runs to megabytes.
 */
export type NoteDocumentOcrLayout = {
	v: number;
	truncated?: boolean;
	/** Keyed by 1-based page number, as a string (it came from JSON). */
	pages: Record<string, { t: string; b: [number, number, number, number] }[]>;
};

export async function fetchNoteDocumentOcrLayout(versionId: string): Promise<NoteDocumentOcrLayout | null> {
	const response = await fetchJson<{ layout: NoteDocumentOcrLayout | null }>(
		`/api/note-documents/ocr-layout?versionId=${encodeURIComponent(versionId)}`
	);
	return response.layout ?? null;
}

/** A document as the manifest lists it: the same record minus the (possibly huge) extracted text. */
export type NoteDocumentManifestEntry = Omit<NoteDocumentRecord, 'ocrText' | 'isLocal' | 'syncStatus' | 'lastSyncError' | 'syncPermanentFailure'>;

export type NoteDocumentManifestResponse = {
	/** Server time taken before it looked; anything newer may not be listed yet. */
	generatedAt: string;
	documents: NoteDocumentManifestEntry[];
	count: number;
};

/** Every document this user can see, across all their workspaces and shared notes. */
export async function fetchNoteDocumentManifest(): Promise<NoteDocumentManifestResponse> {
	return fetchJson('/api/note-documents/manifest', {}, { timeoutMs: 20000 });
}

export type DocumentConversionStatus = {
	configured: boolean;
	state: 'off' | 'connected' | 'unreachable' | 'auth' | 'libreoffice-down';
	version: string | null;
	checkedAt: string;
};

/** Is the server's document converter (Gotenberg) up? `refresh` skips the server's short cache. */
export async function fetchDocumentConversionStatus(refresh = false): Promise<DocumentConversionStatus> {
	return fetchJson(`/api/document-conversion/status${refresh ? '?refresh=1' : ''}`, {}, { timeoutMs: 10000 });
}

// A flat 90 s cut big prints off halfway on a slow connection, and the queue then started them
// again from zero, forever. Allow 90 s plus a second for every 128 KB (a 1 Mbps floor).
function uploadTimeoutMs(files: readonly File[]): number {
	const bytes = files.reduce((total, file) => total + file.size, 0);
	return 90_000 + Math.ceil(bytes / (128 * 1024)) * 1000;
}

export async function uploadNoteDocuments(docId: string, files: readonly File[]): Promise<NoteDocumentListResponse> {
	// Never for an encrypted workspace's note: it would reach the server readable (encryptedWorkspaceSet.ts).
	refuseIfEncryptedDoc(docId);
	const formData = new FormData();
	formData.append('docId', docId);
	for (const file of files) {
		formData.append('file', file);
	}
	return fetchJson('/api/note-documents', {
		method: 'POST',
		body: formData,
	}, { timeoutMs: uploadTimeoutMs(files) });
}

/** One revision of a document. Markup belongs to the version it was drawn on (D7). */
export type NoteDocumentVersionRecord = {
	id: string;
	versionNumber: number;
	uploadedByUserId: string;
	fileName: string;
	fileExtension: string;
	mimeType: string;
	byteSize: number;
	pageCount: number | null;
	createdAt: string;
	conversionStatus: NoteDocumentConversionStatus;
	/** Someone has marked this version up, so housekeeping will never remove it on its own. */
	hasMarkup: boolean;
	viewPdfUrl: string | null;
	originalUrl: string;
	previewUrl: string;
	thumbnailUrl: string;
};

export type NoteDocumentVersionListResponse = {
	documentId: string;
	latestVersionNumber: number;
	/** How many recent versions are kept automatically. */
	keepAutomatically: number;
	/** Newest first. */
	versions: NoteDocumentVersionRecord[];
};

export async function listNoteDocumentVersions(documentId: string): Promise<NoteDocumentVersionListResponse> {
	return fetchJson(`/api/note-documents/${encodeURIComponent(documentId)}/versions`, {}, { timeoutMs: 15000 });
}

/** Replaces a document with a new revision. The old versions (and their markup) stay in the history. */
export async function uploadNoteDocumentVersion(
	documentId: string,
	file: File,
): Promise<NoteDocumentVersionListResponse & { document: NoteDocumentRecord; prunedVersionIds: string[] }> {
	const formData = new FormData();
	formData.append('file', file);
	return fetchJson(`/api/note-documents/${encodeURIComponent(documentId)}/versions`, {
		method: 'POST',
		body: formData,
	}, { timeoutMs: uploadTimeoutMs([file]) });
}

export async function deleteNoteDocumentVersion(documentId: string, versionId: string): Promise<NoteDocumentVersionListResponse & { ok: true }> {
	return fetchJson(`/api/note-documents/${encodeURIComponent(documentId)}/versions/${encodeURIComponent(versionId)}`, {
		method: 'DELETE',
	}, { timeoutMs: 15000 });
}

/**
 * Rename a document. `name` is without an extension (the latest version's is kept); an empty
 * name goes back to the file's own name. Versions keep the names they were uploaded with.
 */
export async function renameNoteDocument(documentId: string, name: string): Promise<{ document: NoteDocumentRecord }> {
	return fetchJson(`/api/note-documents/${encodeURIComponent(documentId)}`, {
		method: 'PATCH',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ name }),
	}, { timeoutMs: 10000 });
}

export async function deleteNoteDocument(documentId: string): Promise<{ ok: true; documentId: string }> {
	return fetchJson(`/api/note-documents/${encodeURIComponent(documentId)}`, {
		method: 'DELETE',
	});
}
