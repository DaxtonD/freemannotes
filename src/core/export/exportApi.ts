import { fetchPatiently, postPatiently } from '../patientFetch';

// Talking to the server for an export (server/workspaceExport.js is the other end).

export type ExportManifestNote = {
	noteId: string;
	docId: string;
	/** Left out when this person never chose one, which means "use the note's own". */
	color?: string | null;
	pinned: boolean;
	reminderAt: string | null;
	shared: { collectionId: string | null; labelIds: string[] } | null;
};

export type ExportManifest = {
	notes: ExportManifestNote[];
	labels: Array<{ id: string; name: string }>;
	collections: Array<{ id: string; name: string; parentId: string | null }>;
};

export type ExportImage = { id: string; fileName: string; mimeType: string; byteSize: number; url: string };

export type ExportDocument = {
	id: string;
	fileName: string;
	mimeType: string;
	byteSize: number;
	url: string;
	/** The PDF its markup is drawn on: itself, or the converted copy of an office file. */
	pdfUrl: string | null;
	/** base64 Yjs state of what's drawn on it. */
	markup: string | null;
};

export type ExportNote = { docId: string; state: string; images: ExportImage[]; documents: ExportDocument[] };

/** The server caps a request at this many notes. */
export const NOTES_PER_REQUEST = 50;

export function fetchExportManifest(workspaceId: string, signal?: AbortSignal): Promise<ExportManifest> {
	return fetchPatiently(`/api/workspaces/${encodeURIComponent(workspaceId)}/export/manifest`, { signal }, (response) => response.json() as Promise<ExportManifest>);
}

export async function fetchExportNotes(docIds: readonly string[], signal?: AbortSignal): Promise<ExportNote[]> {
	const { notes } = await postPatiently<{ notes: ExportNote[] }>('/api/export/notes', { docIds }, signal);
	return notes;
}

export function fetchExportFile(url: string, signal?: AbortSignal): Promise<Blob> {
	return fetchPatiently(url, { signal }, (response) => response.blob());
}
