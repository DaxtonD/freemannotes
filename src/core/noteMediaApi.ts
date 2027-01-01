import { fetchJsonWithTimeout } from './network';
import { refuseIfEncryptedDoc } from './e2ee/encryptedWorkspaceSet';
import { appendMoveDebugQuery, getMoveDebugTraceIdForDocId } from './moveDebugTrace';

async function fetchJson<T>(
	input: RequestInfo | URL,
	init: RequestInit = {},
	options: { requestName?: string; timeoutMs?: number } = {}
): Promise<T> {
	return fetchJsonWithTimeout<T>(input, {
		credentials: 'include',
		requestName: options.requestName || 'note-media',
		timeoutMs: options.timeoutMs ?? 4000,
		...init,
	});
}

export type NoteImageRecord = {
	id: string;
	docId: string;
	sourceWorkspaceId: string;
	sourceNoteId: string;
	mimeType: string;
	byteSize: number;
	width: number | null;
	height: number | null;
	thumbnailWidth: number | null;
	thumbnailHeight: number | null;
	sourceUrl: string | null;
	fileName: string | null;
	/** The id this photo had in the upload queue of the device that sent it (see uploadNoteImages). */
	clientUploadId?: string | null;
	assetStatus: string;
	ocrStatus: string;
	ocrText: string;
	ocrError: string | null;
	createdAt: string;
	updatedAt: string;
	originalUrl: string;
	thumbnailUrl: string;
};

export type NoteImageListResponse = {
	images: NoteImageRecord[];
	count: number;
};

export type NoteSearchGroup = {
	kind: 'workspace' | 'shared-workspace' | 'shared';
	label: string;
	workspaceId: string | null;
};

export type NoteSearchMatchKind = 'note' | 'ocr' | 'imageName' | 'collaborator' | 'link' | 'document' | 'collection' | 'label';

export type NoteSearchNoteType = 'text' | 'checklist' | 'drawing';

/** A document a search matched, with enough of it to open on the spot. */
import type { NoteDocumentRecord } from './noteDocumentApi';

export type NoteSearchDocumentMatch = {
	document: NoteDocumentRecord;
	snippet: string;
	/** The query was found in the document's text rather than its name, so the viewer jumps to it. */
	matchedText: boolean;
};

export type NoteSearchImageMatch = {
	id: string;
	fileName: string;
	originalUrl: string;
	thumbnailUrl: string;
	snippet: string;
};

export type NoteSearchLinkMatch = {
	url: string;
	title: string;
	hostname: string;
	imageUrl: string | null;
	/**
	 * The page text around the match, when the match is somewhere the title doesn't show (the
	 * page's description or text). Empty when the title shows it; absent from older servers.
	 */
	snippet?: string;
};

export type NoteSearchResult = {
	docId: string;
	noteId: string;
	title: string;
	archived: boolean;
	/** 'text' when an older server build doesn't send it — the filter chips treat it as a note. */
	type: NoteSearchNoteType;
	group: NoteSearchGroup;
	matchKinds: NoteSearchMatchKind[];
	collaboratorMatches: string[];
	collectionMatches: string[];
	labelMatches: string[];
	/**
	 * The note's own text: centred on the match when the note itself matched ('note' in
	 * matchKinds), its opening otherwise. Never an attachment's text: that belongs to its row.
	 */
	snippet: string;
	documentMatches?: NoteSearchDocumentMatch[];
	imageMatches?: NoteSearchImageMatch[];
	linkMatches?: NoteSearchLinkMatch[];
	imageCount: number;
	thumbnailUrl: string | null;
	updatedAt: string;
	openWorkspaceId: string | null;
	openNoteId: string | null;
	folderName: string | null;
	/**
	 * Whether this user may write to the note (a workspace viewer or a view-only share may not).
	 * Missing from older servers: treat missing as yes, and let the note itself have the last word.
	 */
	canEdit?: boolean;
};

export type NoteSearchResponse = {
	query: string;
	results: NoteSearchResult[];
	count: number;
	/** How long the server's own work took, for the ?syncDiag=1 report. Absent from older servers. */
	timing?: { documents: number; loadMs: number; decodeMs: number; totalMs: number };
};

/** A list is a few hundred bytes; this is how long a first try gets. Retries get longer (noteMediaStore). */
export const NOTE_IMAGE_LIST_TIMEOUT_MS = 4000;

export async function listNoteImages(docId: string, options: { timeoutMs?: number } = {}): Promise<NoteImageListResponse> {
	const traceId = getMoveDebugTraceIdForDocId(docId);
	return fetchJson(appendMoveDebugQuery(`/api/note-media?docId=${encodeURIComponent(docId)}`, traceId), {}, {
		requestName: 'note-media-list',
		timeoutMs: options.timeoutMs ?? NOTE_IMAGE_LIST_TIMEOUT_MS,
	});
}

/** The most notes one list-many request may name; the server refuses more. */
export const NOTE_LIST_MANY_MAX_DOCS = 200;

export type NoteImageListManyResponse = {
	/** Keyed by the docId as sent. A note with no photos maps to []. */
	imagesByDocId: Record<string, NoteImageRecord[]>;
	/** Same meaning as a 403 from listNoteImages: keep whatever you already have. */
	denied: string[];
};

/** Photos for many notes in one round trip. See server/attachmentListMany.js. */
export async function listNoteImagesForDocs(docIds: readonly string[], options: { timeoutMs?: number } = {}): Promise<NoteImageListManyResponse> {
	return fetchJson('/api/note-media/list-many', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ docIds }),
	}, {
		requestName: 'note-media-list-many',
		timeoutMs: options.timeoutMs ?? NOTE_IMAGE_LIST_MANY_TIMEOUT_MS,
	});
}

// One request now carries what used to be up to 200, and the server checks access for each note
// that has photos, so it legitimately takes longer than a single list. Nothing waits on it: the
// gallery has already drawn what this device knows. Failing just leaves that on screen.
const NOTE_IMAGE_LIST_MANY_TIMEOUT_MS = 20_000;

export async function uploadNoteImages(
	docId: string,
	files: readonly File[],
	options: {
		timeoutMs?: number;
		/**
		 * The photo's id in this device's upload queue. Sending the same photo again with the same
		 * id (the answer got lost, two copies of the app, a double tap) gets back the photo already
		 * saved instead of a second copy. One photo per request when it's given.
		 */
		clientUploadId?: string;
	} = {},
): Promise<NoteImageListResponse> {
	// Never for an encrypted workspace's note: it would reach the server readable (encryptedWorkspaceSet.ts).
	refuseIfEncryptedDoc(docId);
	const formData = new FormData();
	formData.append('docId', docId);
	if (options.clientUploadId) formData.append('clientUploadId', options.clientUploadId);
	for (const file of files) {
		formData.append('file', file);
	}
	return fetchJson('/api/note-media', {
		method: 'POST',
		body: formData,
	}, {
		requestName: 'note-media-upload',
		timeoutMs: options.timeoutMs ?? 90_000,
	});
}

export async function importNoteImageUrl(docId: string, imageUrl: string): Promise<{ image: NoteImageRecord }> {
	// Never for an encrypted workspace's note: it would reach the server readable (encryptedWorkspaceSet.ts).
	refuseIfEncryptedDoc(docId);
	return fetchJson('/api/note-media/import-url', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ docId, imageUrl }),
	}, {
		requestName: 'note-media-import-url',
		timeoutMs: 45000,
	});
}

export async function deleteNoteImage(imageId: string): Promise<{ ok: true; imageId: string }> {
	return fetchJson(`/api/note-media/${encodeURIComponent(imageId)}`, {
		method: 'DELETE',
	}, {
		requestName: 'note-media-delete',
		timeoutMs: 10000,
	});
}

/** Rename an image. `name` is without an extension; the server keeps the image's own. */
export async function renameNoteImage(imageId: string, name: string): Promise<{ image: NoteImageRecord }> {
	return fetchJson(`/api/note-media/${encodeURIComponent(imageId)}`, {
		method: 'PATCH',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ name }),
	}, {
		requestName: 'note-media-rename',
		timeoutMs: 10000,
	});
}

/**
 * Global search across every workspace. The caller owns cancellation and the deadline, because
 * search is the one call where neither has a sensible shared default: results arrive beside
 * locally-computed ones that are already on screen, so a slow server costs nothing to wait for,
 * and a superseded query must stop consuming a bad connection rather than run to completion.
 */
export async function searchNotes(
	query: string,
	options: { signal?: AbortSignal; timeoutMs?: number } = {}
): Promise<NoteSearchResponse> {
	return fetchJson(
		`/api/search?q=${encodeURIComponent(query)}`,
		options.signal ? { signal: options.signal } : {},
		{ requestName: 'global-search', timeoutMs: options.timeoutMs }
	);
}