import { v4 as uuidv4 } from 'uuid';
import { getDocumentUploadMaxBytes } from '../instanceConfig';
import { getUserNoteColorPrefsSnapshot, saveUserNoteColors } from '../noteColorPreferences';
import type { NoteColorToken } from '../noteColors';
import { queueNoteDocumentsForUpload } from '../noteDocumentStore';
import { queueNoteImagesForUpload } from '../noteMediaStore';
import { pinNotes } from '../notePinPreferences';
import { postPatiently, RequestError } from '../patientFetch';
import type { ImportFile } from './ImportTypes';

// What an import needs from the rest of the app. Kept apart from runImport so the import itself can
// be tested without a browser.

export type ImportServices = {
	newId: () => string;
	createWorkspace: (name: string, signal?: AbortSignal) => Promise<string>;
	queueFiles: (args: { userId: string; docId: string; files: readonly ImportFile[] }) => Promise<{ queued: number; leftOut: string[] }>;
	savePreferences: (args: { deviceId: string; colors: ReadonlyArray<{ noteId: string; color: NoteColorToken }>; pinnedDocIds: readonly string[] }) => void;
	/** How many notes have a colour chosen already. */
	colorCount: () => number;
};

/** MAX_SOURCE_FILE_BYTES in server/noteMediaRouter.js. */
const MAX_IMAGE_BYTES = 32 * 1024 * 1024;

/**
 * Makes a workspace. Names are unique across the whole server, so "Google Keep" may well belong to
 * somebody else here: then it's "Google Keep 2". The id is ours, which makes asking twice harmless.
 */
export async function createWorkspace(name: string, signal?: AbortSignal): Promise<string> {
	const id = uuidv4();
	for (let count = 1; ; count += 1) {
		try {
			await postPatiently('/api/workspaces', { id, name: count > 1 ? `${name} ${count}` : name }, signal);
			return id;
		} catch (error) {
			if (!(error instanceof RequestError) || error.status !== 409 || count >= 200) throw error;
		}
	}
}

async function queueFiles({ userId, docId, files }: { userId: string; docId: string; files: readonly ImportFile[] }): Promise<{ queued: number; leftOut: string[] }> {
	const images: File[] = [];
	const documents: File[] = [];
	const leftOut: string[] = [];
	for (const { name, kind, file } of files) {
		try {
			const blob = await file.blob();
			if (blob.size === 0 || blob.size > (kind === 'image' ? MAX_IMAGE_BYTES : getDocumentUploadMaxBytes())) { leftOut.push(name); continue; }
			(kind === 'image' ? images : documents).push(new File([blob], name, { type: blob.type }));
		} catch (error) {
			console.warn('[import] could not read', name, error);
			leftOut.push(name);
		}
	}
	// Both put the file in IndexedDB before they return. The uploading itself happens behind our back.
	if (images.length > 0) await queueNoteImagesForUpload({ userId, docId, files: images, waitForUpload: false });
	if (documents.length > 0) await queueNoteDocumentsForUpload({ userId, docId, files: documents });
	return { queued: images.length + documents.length, leftOut };
}

export const importServices: ImportServices = {
	newId: uuidv4,
	createWorkspace,
	queueFiles,
	savePreferences: ({ deviceId, colors, pinnedDocIds }) => {
		if (colors.length > 0) saveUserNoteColors(deviceId, colors);
		if (pinnedDocIds.length > 0) pinNotes(deviceId, pinnedDocIds);
	},
	colorCount: () => Object.keys(getUserNoteColorPrefsSnapshot()).length,
};
