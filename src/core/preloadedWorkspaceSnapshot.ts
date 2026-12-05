import type * as Y from 'yjs';
import { selectPreloadSnapshotNoteIds } from './noteRenderable';
import { buildWorkspaceRenderSnapshotNote, type WorkspaceRenderSnapshotNote } from './workspaceRenderSnapshot';

/**
 * Turn a workspace the background preload just pulled down into a render snapshot, so switching
 * to it later draws cards straight away instead of showing the splash.
 *
 * Why this matters: App's workspace-switch effect skips the splash entirely when
 * hasWorkspaceRenderSnapshot(target) is true, and only NoteGrid ever wrote one, for the workspace
 * on screen. So the preload had already put every note into IndexedDB, and a switch to a workspace
 * you'd never opened on this device STILL sat on the splash, because nothing had ever drawn it.
 * With one-tap switching from the + button that splash would be the first thing you saw.
 *
 * Deliberately thinner than what NoteGrid writes after a real visit, and it gets overwritten by
 * that the first time you actually go there:
 * - no reminder times, collaborator counts, attachment counts or link previews. All of those come
 *   from per-device caches that only fill once the workspace is open, and they pop in a moment
 *   after the switch rather than holding it up.
 * - no notes shared WITH you (`shared-placement:` ids). Their collection and labels live on the
 *   server-side placement row, not in the doc, so a snapshot built from the doc alone would cache
 *   them as empty. NoteGrid's own write then keeps the previous snapshot's values while the
 *   placement loads, which would carry that empty forward. Better to leave them out: they draw
 *   from the server's note-digest shells, as they did before this existed.
 * - notes whose doc is still blank (their sync timed out) are skipped for the same reason.
 */
export function buildPreloadedWorkspaceSnapshot(args: {
	workspaceId: string;
	orderedNoteIds: readonly string[];
	docsByNoteId: ReadonlyMap<string, Y.Doc>;
	userId: string | null;
}): { orderedIds: string[]; notes: WorkspaceRenderSnapshotNote[] } {
	const notes: WorkspaceRenderSnapshotNote[] = [];
	for (const noteId of selectPreloadSnapshotNoteIds(args.orderedNoteIds, args.docsByNoteId)) {
		const doc = args.docsByNoteId.get(noteId);
		if (!doc) continue;
		notes.push(buildWorkspaceRenderSnapshotNote({
			noteId,
			doc,
			// An owned note's room name, which is also what per-user pins are keyed by.
			docId: `${args.workspaceId}:${noteId}`,
			userId: args.userId,
			reminderAt: null,
		}));
	}
	return { orderedIds: [...args.orderedNoteIds], notes };
}
