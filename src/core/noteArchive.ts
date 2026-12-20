// Who an archived note is archived FOR.
//
// The flag lives inside the note's own document, so everyone who has the note has the flag. In a
// workspace that's what you want: it's one set of notes, and tidying it tidies it for the team, the
// same as Trash. A note somebody shared WITH you is different. It's their document, sitting in your
// grid under a `shared-placement:` id, and them clearing out their own grid is no reason for it to
// vanish from yours. So those are never treated as archived, and never offer to be.

const SHARED_WITH_ME_PREFIX = 'shared-placement:';

/** Whether this person can archive the note at all. Being allowed to edit it is checked separately. */
export function canArchiveNote(noteId: string): boolean {
	return Boolean(noteId) && !noteId.startsWith(SHARED_WITH_ME_PREFIX);
}

/** Whether the note's own "archived" flag counts in this person's grid. */
export function isArchivedHere(noteId: string, archived: boolean): boolean {
	return archived && canArchiveNote(noteId);
}
