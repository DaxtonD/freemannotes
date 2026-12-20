import { postPatiently, fetchPatiently } from '../patientFetch';
import type { ImportPlatform } from './ImportTypes';

// Talking to the server for an import (server/workspaceImport.js is the other end). Every one of
// these can be sent twice without doing anything twice.

/** The server caps a batch at this many notes. */
export const NOTES_PER_BATCH = 25;

export type PreparedImport = {
	/** In the order they were asked for. */
	labelIds: string[];
	collectionIds: Array<string | null>;
	/** Notes from this export that are in the workspace already. */
	existing: Array<{ sourceKey: string; noteId: string; filesPending: boolean }>;
};

export type ImportRecord = {
	id: string;
	source: ImportPlatform;
	workspaceId: string;
	workspaceName: string;
	noteCount: number;
	createdAt: string;
	undoneAt: string | null;
};

export const prepareImport = (body: {
	importId: string;
	workspaceId: string;
	source: ImportPlatform;
	labels: readonly string[];
	collections: ReadonlyArray<readonly string[]>;
	sourceKeys: readonly string[];
}, signal?: AbortSignal): Promise<PreparedImport> => postPatiently('/api/import/prepare', body, signal);

export const sendImportBatch = (body: {
	importId: string;
	notes: ReadonlyArray<{ noteId: string; sourceKey: string; state: string; hasFiles: boolean }>;
}, signal?: AbortSignal): Promise<{ savedNoteIds: string[]; errors: Array<{ noteId: string; error: string }> }> => postPatiently('/api/import/batch', body, signal);

/** These notes' photos are safely in the upload queue, so nobody needs to queue them again. */
export const markFilesQueued = (importId: string, noteIds: readonly string[], signal?: AbortSignal): Promise<unknown> => (
	postPatiently('/api/import/files-queued', { importId, noteIds }, signal));

export const fetchImports = (signal?: AbortSignal): Promise<ImportRecord[]> => (
	fetchPatiently('/api/imports', { signal }, async (response) => (await response.json() as { imports: ImportRecord[] }).imports));

/** Moves an import's notes to the trash. The server does a hundred at a time and says how many are left. */
export async function undoImport(importId: string, onProgress?: (remaining: number) => void, signal?: AbortSignal): Promise<void> {
	for (;;) {
		const { remaining } = await postPatiently<{ remaining: number }>('/api/import/undo', { importId }, signal);
		onProgress?.(remaining);
		if (remaining === 0) return;
	}
}
