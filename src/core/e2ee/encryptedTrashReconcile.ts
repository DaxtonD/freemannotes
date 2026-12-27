// Making the server's trash stamps agree with this device's copies (plan decision 45d).
//
// The server deletes an encrypted note for good once its stamp is old enough, and the stamp only
// changes when a device tells it (encryptedTrashReporter.ts). A restore that never got there (storage
// cleared before it was sent, a device that died first) would leave a note the person can see and
// use scheduled for deletion. So when an encrypted workspace opens, the device compares the server's
// list with its own copies and reports whatever differs, in either direction.
//
// The one trap: a copy that hasn't loaded (an empty stub) reads as "not trashed". Those are UNKNOWN
// and skipped, never reported, or opening a workspace on a fresh device would "restore" every note in
// its trash.

import { fetchWithTimeout } from '../network';
import { reportEncryptedTrash } from './encryptedTrashReporter';

const LIST_TIMEOUT_MS = 15000;

export interface LocalTrashState {
	room: string;
	/** null: this device has no real copy of the note yet, so it can't say. */
	trashed: boolean | null;
}

/** What to report so the server matches this device. Pure. */
export function trashDifferences(serverTrashed: ReadonlySet<string>, local: readonly LocalTrashState[]): Array<{ room: string; trashed: boolean }> {
	const out: Array<{ room: string; trashed: boolean }> = [];
	for (const { room, trashed } of local) {
		if (trashed === null) continue;
		const serverSays = serverTrashed.has(room);
		if (serverSays !== trashed) out.push({ room, trashed });
	}
	return out;
}

/** The rooms the server believes are trashed, or null when it can't be asked right now. */
export async function fetchServerTrash(workspaceId: string): Promise<Set<string> | null> {
	if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
	try {
		const response = await fetchWithTimeout(`/api/e2ee/trash?workspace=${encodeURIComponent(workspaceId)}`, {
			credentials: 'include',
			cache: 'no-store',
			timeoutMs: LIST_TIMEOUT_MS,
			requestName: 'e2ee-trash-list',
		});
		if (!response.ok) return null;
		const body = (await response.json().catch(() => null)) as { trashed?: Array<{ room?: unknown }> } | null;
		if (!body || !Array.isArray(body.trashed)) return null;
		return new Set(body.trashed.map((entry) => entry?.room).filter((room): room is string => typeof room === 'string'));
	} catch {
		return null;
	}
}

/** Compares and reports. Returns how many notes were corrected. */
export async function reconcileEncryptedTrash(args: {
	userId: string;
	workspaceId: string;
	readLocal: () => Promise<LocalTrashState[]>;
}): Promise<number> {
	const serverTrashed = await fetchServerTrash(args.workspaceId);
	if (!serverTrashed) return 0;
	const differences = trashDifferences(serverTrashed, await args.readLocal());
	for (const { room, trashed } of differences) reportEncryptedTrash(args.userId, room, trashed);
	return differences.length;
}
