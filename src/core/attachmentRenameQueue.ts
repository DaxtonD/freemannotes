import { setPendingAttachmentName, clearPendingAttachmentNames, type AttachmentKind } from './attachmentNames';
import { renameNoteDocument } from './noteDocumentApi';
import { applyServerNoteDocument, emitNoteDocumentsChanged, refreshRemoteNoteDocuments } from './noteDocumentStore';
import { renameNoteImage } from './noteMediaApi';
import { applyPendingImageNames, applyServerNoteImage, emitNoteMediaChanged, refreshRemoteNoteImages } from './noteMediaStore';

// Renaming an attached image or document, offline included.
//
// A rename shows at once on this device (attachmentNames.ts lays it over both stores) and is sent
// to the server as soon as there is one to send it to, the same way the note-delete and
// drawing-access queues replay: kept per user in localStorage, sent on start-up, on `online`, and
// right after the rename. Only the latest name per attachment is kept, since that's the only one
// that matters, so renaming three times offline is one request later.
//
// A rename the server refuses outright (the attachment is gone, or you can no longer edit the
// note) is dropped, and the next refresh shows the name the server has. Anything else, a timeout,
// no signal, a 500, stays queued and is tried again.

type PendingRename = {
	kind: AttachmentKind;
	id: string;
	docId: string;
	/** Without an extension. '' for a document means "back to the file's own name". */
	name: string;
	queuedAt: string;
};

const storageKey = (userId: string): string => `freemannotes.pendingAttachmentRenames.v1:${userId}`;

let activeUserId: string | null = null;
let pending: PendingRename[] = [];
let flushing: Promise<void> | null = null;

function isRenameRow(value: unknown): value is PendingRename {
	const row = value as PendingRename;
	return Boolean(row)
		&& (row.kind === 'image' || row.kind === 'document')
		&& typeof row.id === 'string' && row.id.length > 0
		&& typeof row.docId === 'string' && row.docId.length > 0
		&& typeof row.name === 'string';
}

function loadUser(userId: string): void {
	if (activeUserId === userId) return;
	activeUserId = userId;
	clearPendingAttachmentNames();
	pending = [];
	try {
		const parsed: unknown = JSON.parse(window.localStorage.getItem(storageKey(userId)) || '[]');
		if (Array.isArray(parsed)) pending = parsed.filter(isRenameRow);
	} catch {
		pending = [];
	}
	for (const row of pending) setPendingAttachmentName(row.kind, row.id, row.name);
}

function save(): void {
	if (!activeUserId) return;
	try {
		if (pending.length === 0) window.localStorage.removeItem(storageKey(activeUserId));
		else window.localStorage.setItem(storageKey(activeUserId), JSON.stringify(pending));
	} catch {
		// Private mode or full storage: the rename is still in memory and is sent this session.
	}
}

function showLocally(row: Pick<PendingRename, 'kind' | 'docId'>): void {
	if (row.kind === 'image') applyPendingImageNames(row.docId);
	else emitNoteDocumentsChanged(row.docId);
}

/** Rename an image or document now, on this device, and send it to the server when it can be. */
export function renameAttachment(args: { userId: string; kind: AttachmentKind; id: string; docId: string; name: string }): void {
	if (!args.userId || !args.id || !args.docId) return;
	loadUser(args.userId);
	const row: PendingRename = { kind: args.kind, id: args.id, docId: args.docId, name: args.name, queuedAt: new Date().toISOString() };
	pending = [...pending.filter((entry) => !(entry.kind === row.kind && entry.id === row.id)), row];
	save();
	setPendingAttachmentName(row.kind, row.id, row.name);
	showLocally(row);
	void flushAttachmentRenames(args.userId);
}

function statusOf(error: unknown): number {
	const status = (error as { status?: unknown } | null)?.status;
	return typeof status === 'number' ? status : 0;
}

// After the server confirms, refreshing the list is not enough on its own. A refresh asked for while
// the rename was in flight shares its fetch with this one, and that fetch was answered before the
// rename: landing afterwards, it put the old name back, which then stuck until a restart (seen on
// production in 1.30.0, where the round trips are long enough for the overlap to be the usual case).
// So: let whatever fetch is in flight settle, and then write the server's own answer on top of it.
// The pending name keeps covering the list the whole time, so nothing flickers.
async function sendOne(row: PendingRename): Promise<void> {
	if (row.kind === 'image') {
		const { image } = await renameNoteImage(row.id, row.name);
		await refreshRemoteNoteImages(row.docId, { force: true }).catch(() => undefined);
		await applyServerNoteImage(image);
	} else {
		const { document } = await renameNoteDocument(row.id, row.name);
		await refreshRemoteNoteDocuments(row.docId, { userId: activeUserId, force: true }).catch(() => undefined);
		await applyServerNoteDocument(document);
	}
}

/** Send whatever renames are waiting. Safe to call any time; it does nothing offline. */
export async function flushAttachmentRenames(userId: string): Promise<void> {
	if (!userId || typeof navigator === 'undefined' || navigator.onLine === false) return;
	loadUser(userId);
	if (flushing) return flushing;
	flushing = (async () => {
		for (const row of [...pending]) {
			if (activeUserId !== userId) return;
			try {
				await sendOne(row);
			} catch (error) {
				const status = statusOf(error);
				// Gone, not ours to edit any more, or a name the server won't take: it will never
				// succeed, so stop trying and let the server's name come back.
				const refused = status === 400 || status === 403 || status === 404;
				if (!refused) return;
			}
			// A newer rename of the same thing may have been queued while this one was in flight;
			// that one still needs sending.
			const stillLatest = pending.find((entry) => entry.kind === row.kind && entry.id === row.id);
			if (stillLatest && stillLatest.queuedAt === row.queuedAt) {
				pending = pending.filter((entry) => entry !== stillLatest);
				save();
				setPendingAttachmentName(row.kind, row.id, null);
			}
			if (row.kind === 'image') emitNoteMediaChanged(row.docId);
			else emitNoteDocumentsChanged(row.docId);
		}
	})();
	try {
		await flushing;
	} finally {
		flushing = null;
	}
}

/**
 * Load this user's waiting renames and send them, then again whenever the connection comes back.
 * Returns the cleanup.
 */
export function startAttachmentRenameSync(userId: string): () => void {
	if (!userId || typeof window === 'undefined') return () => undefined;
	loadUser(userId);
	for (const row of pending) showLocally(row);
	const handleOnline = (): void => {
		void flushAttachmentRenames(userId);
	};
	window.addEventListener('online', handleOnline);
	void flushAttachmentRenames(userId);
	return () => window.removeEventListener('online', handleOnline);
}
