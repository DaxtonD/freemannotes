/**
 * Trash, archive, restore or delete a pile of notes in one go: what select mode's bar and the
 * Archive view's "Move all to trash" both run.
 *
 * Each note still goes through the same one-note path a menu tap uses (App hands those in), so
 * the reminder cleanup, the "what changed" chips and the editor-close tail can't drift between a
 * single trash and a batch one. What this file adds is the asking: ONE question for the whole
 * batch, and only when it's warranted (a share ends, or nothing can be undone) — a confirm per
 * note is exactly the chore this exists to remove.
 *
 * Every write is local first, like the rest of the app: the cards go at once, and each note
 * reaches the server over its own connection afterwards. Hundreds of notes take a while to
 * finish syncing (the handshake path serves ~7 a second through Cloudflare), which is fine:
 * nothing waits on it, and an unsent change is remembered across restarts.
 */
import { canArchiveNote } from './noteArchive';

export type BatchProgress = { done: number; total: number };

export type NoteBatchDeps = {
	/** Who a trash would cut off: trashShareGate's lookupSharesBeforeTrash, passed in so tests can load this file. */
	lookupShares: (noteId: string) => Promise<{ collaboratorIds: string[] }>;
	/** A note shared WITH you, if this is one. Trashing it means leaving it. */
	sharedPlacementFor: (noteId: string) => { roomId: string } | null;
	/** The ordinary one-note trash, told the share question is already answered. */
	trashOne: (noteId: string) => Promise<void>;
	/** Leave a note shared with you, without asking again. */
	leaveSharedOne: (noteId: string, roomId: string) => void;
	revokeCollaborator: (collaboratorId: string) => Promise<unknown>;
	setArchivedOne: (noteId: string, archived: boolean) => Promise<void>;
	restoreOne: (noteId: string) => Promise<void>;
	deleteForeverOne: (noteId: string) => Promise<void>;
	confirm: (message: string) => boolean;
	showMessage: (message: string) => void;
	t: (key: string) => string;
	onProgress?: (progress: BatchProgress | null) => void;
	/**
	 * The batch is going ahead (any question was answered yes) and these notes are about to leave
	 * the view. App hides them all in this one render, so the grid closes up ONCE instead of
	 * reshuffling every time a slice of twelve finishes - which is what it did at first.
	 */
	onBegin?: (noteIds: readonly string[]) => void;
	/** Done. `failedIds` didn't make it, so they should come back into view. */
	onSettled?: (failedIds: readonly string[]) => void;
};

/** How many notes are worked on at once. Enough to be quick, few enough not to open a thousand docs in one tick. */
const BATCH_SIZE = 12;

export async function runInBatches<T>(
	items: readonly T[],
	work: (item: T) => Promise<void>,
	onProgress?: (progress: BatchProgress | null) => void,
	size = BATCH_SIZE,
): Promise<{ failed: T[] }> {
	const failed: T[] = [];
	for (let start = 0; start < items.length; start += size) {
		const slice = items.slice(start, start + size);
		const results = await Promise.allSettled(slice.map((item) => work(item)));
		results.forEach((result, index) => {
			if (result.status === 'rejected') failed.push(slice[index]);
		});
		onProgress?.({ done: Math.min(items.length, start + size), total: items.length });
		// The cards are already gone (onBegin hid them all at once); this just lets the progress
		// count paint and keeps the page responsive. A yield, not a delay: nothing waits on time.
		if (start + size < items.length) await new Promise((resolve) => setTimeout(resolve, 0));
	}
	onProgress?.(null);
	return { failed };
}

function fill(template: string, values: Record<string, string | number>): string {
	return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));
}

export async function trashNotes(noteIds: readonly string[], deps: NoteBatchDeps, opts?: { confirmAll?: boolean }): Promise<number> {
	const ids = [...new Set(noteIds)];
	if (ids.length === 0) return 0;
	const left: Array<{ noteId: string; roomId: string }> = [];
	const owned: string[] = [];
	for (const noteId of ids) {
		const placement = deps.sharedPlacementFor(noteId);
		if (placement) left.push({ noteId, roomId: placement.roomId });
		else owned.push(noteId);
	}
	// The device's cached share lists: quick, and the server is only asked about a note the grid never showed.
	const shareChecks = await Promise.all(owned.map(async (noteId) => ({
		noteId,
		shares: await deps.lookupShares(noteId).catch(() => ({ collaboratorIds: [] as string[] })),
	})));
	const sharedOwned = shareChecks.filter((entry) => entry.shares.collaboratorIds.length > 0);

	const questions: string[] = [];
	if (opts?.confirmAll) questions.push(fill(deps.t('selection.trashAllConfirm'), { count: ids.length }));
	if (sharedOwned.length > 0) questions.push(fill(deps.t('selection.trashEndsShares'), { count: sharedOwned.length }));
	if (left.length > 0) questions.push(fill(deps.t('selection.trashLeavesShared'), { count: left.length }));
	if (questions.length > 0 && !deps.confirm(questions.join('\n\n'))) return 0;

	// Revoke BEFORE trashing, same as the one-note path: the other order leaves a trashed note
	// other people can still open. A note whose revoke fails stays where it is, and we say so.
	const revokeFailed = new Set<string>();
	for (const entry of sharedOwned) {
		try {
			for (const collaboratorId of entry.shares.collaboratorIds) await deps.revokeCollaborator(collaboratorId);
		} catch {
			revokeFailed.add(entry.noteId);
		}
	}
	const toTrash = owned.filter((noteId) => !revokeFailed.has(noteId));
	deps.onBegin?.([...toTrash, ...left.map((entry) => entry.noteId)]);
	const { failed } = await runInBatches(toTrash, deps.trashOne, deps.onProgress);
	for (const entry of left) deps.leaveSharedOne(entry.noteId, entry.roomId);
	deps.onSettled?.(failed);

	const moved = toTrash.length - failed.length + left.length;
	if (revokeFailed.size > 0 || failed.length > 0) {
		deps.showMessage(fill(deps.t('selection.someNotTrashed'), { count: revokeFailed.size + failed.length }));
	} else {
		deps.showMessage(fill(deps.t('selection.trashed'), { count: moved }));
	}
	return moved;
}

export async function setNotesArchived(noteIds: readonly string[], archived: boolean, deps: NoteBatchDeps): Promise<number> {
	// A note shared with you isn't yours to archive (see noteArchive.ts); those are skipped, not failed.
	const ids = [...new Set(noteIds)].filter(canArchiveNote);
	if (ids.length === 0) return 0;
	deps.onBegin?.(ids);
	const { failed } = await runInBatches(ids, (noteId) => deps.setArchivedOne(noteId, archived), deps.onProgress);
	deps.onSettled?.(failed);
	const count = ids.length - failed.length;
	deps.showMessage(fill(deps.t(archived ? 'selection.archived' : 'selection.unarchived'), { count }));
	return count;
}

export async function restoreNotes(noteIds: readonly string[], deps: NoteBatchDeps): Promise<number> {
	const ids = [...new Set(noteIds)];
	if (ids.length === 0) return 0;
	deps.onBegin?.(ids);
	const { failed } = await runInBatches(ids, deps.restoreOne, deps.onProgress);
	deps.onSettled?.(failed);
	const count = ids.length - failed.length;
	deps.showMessage(fill(deps.t('selection.restored'), { count }));
	return count;
}

export async function deleteNotesForever(noteIds: readonly string[], deps: NoteBatchDeps): Promise<number> {
	const ids = [...new Set(noteIds)];
	if (ids.length === 0) return 0;
	if (!deps.confirm(fill(deps.t('selection.deleteForeverConfirm'), { count: ids.length }))) return 0;
	deps.onBegin?.(ids);
	const { failed } = await runInBatches(ids, deps.deleteForeverOne, deps.onProgress);
	deps.onSettled?.(failed);
	const count = ids.length - failed.length;
	deps.showMessage(fill(deps.t('selection.deletedForever'), { count }));
	return count;
}
