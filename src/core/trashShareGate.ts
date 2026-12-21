/**
 * "Is this note shared with anyone?" — asked right before a trash, answered from the phone.
 *
 * Trashing a note you've shared ends the collaboration, so we ask first. We used to find out by
 * asking the SERVER, and awaiting that before writing a single byte: on a phone with two bars the
 * card sat there for seconds after you'd tapped "Move to trash", and offline it waited for the
 * request to fail. The answer was already on the device the whole time — the grid refreshes every
 * visible note's collaborator list into IndexedDB as it loads (see NoteGrid's collaborator sync),
 * which is what draws the little people chip on the card.
 *
 * So: the cached list decides, and the server is only asked when there is no cached list at all
 * (a note the grid never showed). It fails open — a note you can't trash because the network
 * hiccuped is a worse bug than a share ended without the warning, same as before.
 */
import {
	getNoteShareCollaborators,
	readCachedNoteShareCollaborators,
	type NoteShareCollaboratorSnapshot,
} from './noteShareApi';

export type TrashShareCheck = {
	/** Collaborator row ids, for revoking on confirm. Empty when nothing to warn about. */
	collaboratorIds: string[];
	/** Display names for the confirm dialog. */
	names: string[];
};

const NONE: TrashShareCheck = { collaboratorIds: [], names: [] };

/** The people a trash would cut off: direct shares only. Workspace access isn't a share and has nothing to revoke. */
export function pickDirectShares(snapshot: Pick<NoteShareCollaboratorSnapshot, 'collaborators'> | null | undefined): TrashShareCheck {
	const direct = (snapshot?.collaborators || []).filter((entry) => (
		entry.accessSource !== 'workspace' && !entry.revokedAt
	));
	if (direct.length === 0) return NONE;
	return {
		collaboratorIds: direct.map((entry) => entry.id),
		names: direct
			.map((entry) => (entry.user?.name || entry.user?.email || '').trim())
			.filter(Boolean),
	};
}

export async function lookupSharesBeforeTrash(userId: string | null | undefined, docId: string): Promise<TrashShareCheck> {
	if (userId) {
		const cached = await readCachedNoteShareCollaborators(userId, docId).catch(() => null);
		if (cached) return pickDirectShares(cached);
	}
	if (typeof navigator !== 'undefined' && navigator.onLine === false) return NONE;
	return getNoteShareCollaborators(docId).then(pickDirectShares).catch(() => NONE);
}
