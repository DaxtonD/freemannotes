import * as Y from 'yjs';

// "Does this doc have anything a note card can draw?" Lives here rather than in NoteGrid because
// the grid and the background workspace preload both have to answer it the same way: the preload
// builds a render snapshot that the grid then trusts on a workspace switch, and if the two ever
// disagreed about what counts as a real note, the snapshot would quietly hold blanks the grid
// would never have written itself.

/** Every metadata key a fully initialised note carries. Missing any = still loading or half-synced. */
export function hasCanonicalNoteMetadata(metadata: Y.Map<unknown>): boolean {
	return metadata.has('type')
		&& metadata.has('createdAt')
		&& metadata.has('updatedAt')
		&& metadata.has('trashed')
		&& metadata.has('archived')
		&& metadata.has('collectionId')
		&& metadata.has('labelIds')
		&& metadata.has('reminderAt')
		&& metadata.has('isPinned')
		&& metadata.has('lastAccessedAt');
}

/**
 * Which of a background-preloaded workspace's notes can go into its render snapshot, in order.
 * See preloadedWorkspaceSnapshot.ts for why notes shared with you and still-blank docs stay out.
 * Kept here, away from the snapshot builder, because that one's imports reach React and cannot
 * load in a Node test; this is the part with decisions in it.
 */
export function selectPreloadSnapshotNoteIds(
	orderedNoteIds: readonly string[],
	docsByNoteId: ReadonlyMap<string, Y.Doc>
): string[] {
	return orderedNoteIds.filter((noteId) => {
		if (noteId.startsWith('shared-placement:')) return false;
		const doc = docsByNoteId.get(noteId);
		return Boolean(doc && hasRenderableNoteContent(doc));
	});
}

/** True once a doc has canonical metadata or any actual content to show. */
export function hasRenderableNoteContent(doc: Y.Doc): boolean {
	const metadata = doc.getMap<unknown>('metadata');
	if (hasCanonicalNoteMetadata(metadata)) return true;
	if (doc.getText('title').length > 0) return true;
	if (doc.getText('content').length > 0) return true;
	if (doc.getXmlFragment('contentRich').length > 0) return true;
	if (doc.getArray<Y.Map<unknown>>('checklist').length > 0) return true;
	return false;
}
