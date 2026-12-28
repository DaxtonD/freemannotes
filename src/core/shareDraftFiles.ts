import { isEncryptedDocHere } from './e2ee/encryptedWorkspaceSet';
import { queueNoteDocumentsForUpload } from './noteDocumentStore';
import { queueNoteImagesForUpload } from './noteMediaStore';
import type { ShareDraft } from './sharedInbox';

/**
 * A share's photos and documents onto the new note's upload queues (sharedInbox.ts makes the
 * draft). Both keep the files in IndexedDB before returning and upload in their own time, offline
 * included. Apart from sharedInbox.ts so that one can be tested without the PWA plumbing the
 * upload queues bring along.
 *
 * Not into an encrypted workspace's note: they'd reach the server unencrypted, so they're left out
 * and `filesRefused` says so, for the caller to tell the person (the text still goes in).
 */
export async function queueShareDraftFiles(args: { userId: string; docId: string; draft: ShareDraft }): Promise<{ filesRefused: boolean }> {
	const { userId, docId, draft } = args;
	const hasFiles = draft.images.length > 0 || draft.documents.length > 0;
	if (hasFiles && isEncryptedDocHere(docId)) return { filesRefused: true };
	if (draft.images.length > 0) await queueNoteImagesForUpload({ userId, docId, files: draft.images, waitForUpload: false });
	if (draft.documents.length > 0) await queueNoteDocumentsForUpload({ userId, docId, files: draft.documents });
	return { filesRefused: false };
}
