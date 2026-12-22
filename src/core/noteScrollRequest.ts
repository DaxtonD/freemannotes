// "Open this note at the bottom, once." Something was just added to the end of a note (a share, see
// useShareIntoNote), and the note is about to open: the user should land on what was added, not at
// the top of a long list wondering whether anything happened.
//
// One-shot and per room, kept in memory: NoteEditor takes the request when it opens the note and
// it's gone. Nothing to persist; a request that outlives the page had no note open to act on.

const pending = new Set<string>();

export function requestNoteScrollToEnd(docId: string): void {
	if (docId) pending.add(docId);
}

/** True once for a requested room, then false until it's asked for again. */
export function takeNoteScrollToEnd(docId: string): boolean {
	return pending.delete(docId);
}
