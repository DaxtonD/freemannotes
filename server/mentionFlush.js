'use strict';

// "Send the @mention notifications for this note now": the app asks when an editor closes, so the
// person mentioned hears about it without waiting for the last socket on the note to disconnect.
//
// The request names a note, not a room, and the same note id can have a live room in more than one
// workspace. So each live room for it goes through the very check that opening it would
// (server/roomAccess.js), and only a room this person could open AND write in is flushed: mentions
// come from writing, and nobody gets to hurry along notifications in a note they can't reach.
// Nothing about the answer depends on that, so it can't be used to ask whether a note exists.

const { resolveNoteRoomAccess } = require('./roomAccess');

/**
 * @param {{ prisma: any, adapter: any, session: { userId: string, workspaceId: string | null }, noteId: string }} args
 * @returns {Promise<string[]>} the rooms that were flushed
 */
async function flushMentionsYouCanReach({ prisma, adapter, session, noteId }) {
	if (!adapter || !session || !session.userId || !session.workspaceId || !noteId) return [];
	const flushed = [];
	for (const docName of adapter.activeRoomsForNote(noteId)) {
		const access = await resolveNoteRoomAccess({ prisma, session, raw: docName });
		if (!access.ok || access.readOnly || access.docName !== docName) continue;
		await adapter.flushMentionsForRoom(docName);
		flushed.push(docName);
	}
	return flushed;
}

module.exports = { flushMentionsYouCanReach };
