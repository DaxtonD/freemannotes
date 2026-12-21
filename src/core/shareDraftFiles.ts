import { queueNoteDocumentsForUpload } from './noteDocumentStore';
import { queueNoteImagesForUpload } from './noteMediaStore';
import type { ShareDraft } from './sharedInbox';

/**
 * A share's photos and documents onto the new note's upload queues (sharedInbox.ts makes the
 * draft). Both keep the files in IndexedDB before returning and upload in their own time, offline
 * included. Apart from sharedInbox.ts so that one can be tested without the PWA plumbing the
 * upload queues bring along.
 */
export async function queueShareDraftFiles(args: { userId: string; docId: string; draft: ShareDraft }): Promise<void> {
	const { userId, docId, draft } = args;
	if (draft.images.length > 0) await queueNoteImagesForUpload({ userId, docId, files: draft.images, waitForUpload: false });
	if (draft.documents.length > 0) await queueNoteDocumentsForUpload({ userId, docId, files: draft.documents });
}
