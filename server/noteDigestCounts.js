'use strict';

// What a note card's chip row will show, worked out on the server so a device that has never
// loaded the note can draw the row from its very first frame.
//
// Why: the chip row is a whole row of card height (42px), and it used to arrive on its own, up to
// fifteen seconds after the card, on every card with an attachment or a collaborator at once.
// Measured on a fresh install: every one of those cards grew by the row's height in the same
// moment and shoved everything under it down. The note digest already described the card's
// title, text, checklist and links; images, documents and collaborators were left at 0 because
// they are SQL rows rather than part of the note's Yjs document. They are just as easy to count
// here, so now they are.
//
// These are render hints with the digest's own rules: they lose to anything this device has
// actually loaded (see renderNoteMetaChips in NoteGrid.tsx), so being a little stale costs one
// chip number, never a wrong card.

/**
 * How many people the card's collaborator chip will list, by the same rule the chip itself uses
 * (GET /api/note-shares/collaborators -> mergeVisibleCollaborators -> snapshotToCollaboratorSummary):
 * the direct collaborators, everyone who can see the note through its workspace, and whoever
 * shared it with you, each person once, never counting yourself.
 */
function countCardCollaborators({ viewerUserId, directUserIds = [], workspaceMemberUserIds = [], sharedByUserId = null }) {
	const people = new Set();
	for (const id of [...directUserIds, ...workspaceMemberUserIds, sharedByUserId]) {
		const userId = typeof id === 'string' ? id.trim() : '';
		if (userId && userId !== viewerUserId) people.add(userId);
	}
	return people.size;
}

/**
 * Counts for a batch of digest notes, in three queries however many notes there are.
 *
 * `targets` describes each note's room and how the viewer reaches it:
 *   - an owned note: `{ storedDocId }`; its workspace's members can all see it.
 *   - a note shared with the viewer: `{ storedDocId, viaCollaboratorId, sharedByUserId }`; the
 *     viewer's own collaborator row is not "another person", and the workspace it lives in is
 *     someone else's, so its members are not listed (the collaborators endpoint does the same).
 *
 * Returns a Map from storedDocId to `{ imageCount, documentCount, collaboratorCount }`.
 */
async function loadDigestCounts(prisma, { viewerUserId, workspaceMemberUserIds = [], targets }) {
	const docIds = Array.from(new Set(targets.map((target) => target.storedDocId).filter(Boolean)));
	const counts = new Map();
	if (docIds.length === 0) return counts;

	const [imageGroups, documentGroups, collaboratorRows] = await Promise.all([
		// Same filters as the lists the cards read (GET /api/note-media, /api/note-documents).
		prisma.noteImage.groupBy({
			by: ['docId'],
			where: { docId: { in: docIds }, deletedAt: null, assetStatus: 'READY' },
			_count: { _all: true },
		}),
		prisma.noteDocument.groupBy({
			by: ['docId'],
			where: { docId: { in: docIds }, deletedAt: null },
			_count: { _all: true },
		}),
		prisma.noteCollaborator.findMany({
			where: { docId: { in: docIds }, revokedAt: null },
			select: { id: true, docId: true, userId: true },
		}),
	]);

	const imagesByDoc = new Map(imageGroups.map((group) => [group.docId, group._count._all]));
	const documentsByDoc = new Map(documentGroups.map((group) => [group.docId, group._count._all]));
	const collaboratorsByDoc = new Map();
	for (const row of collaboratorRows) {
		const list = collaboratorsByDoc.get(row.docId);
		if (list) list.push(row);
		else collaboratorsByDoc.set(row.docId, [row]);
	}

	for (const target of targets) {
		if (!target.storedDocId) continue;
		const rows = collaboratorsByDoc.get(target.storedDocId) || [];
		const shared = Boolean(target.viaCollaboratorId);
		counts.set(target.storedDocId, {
			imageCount: imagesByDoc.get(target.storedDocId) || 0,
			documentCount: documentsByDoc.get(target.storedDocId) || 0,
			collaboratorCount: countCardCollaborators({
				viewerUserId,
				directUserIds: rows.filter((row) => row.id !== target.viaCollaboratorId).map((row) => row.userId),
				workspaceMemberUserIds: shared ? [] : workspaceMemberUserIds,
				sharedByUserId: shared ? target.sharedByUserId || null : null,
			}),
		});
	}
	return counts;
}

module.exports = { countCardCollaborators, loadDigestCounts };
