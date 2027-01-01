// Sending an encrypted workspace's unsent edits while nobody has it open.
//
// Ordinary workspaces get this from DocumentManager.flushPreviousWorkspaceEdits, at start-up and on
// reconnect, through /yjs, which refuses encrypted rooms. This is the relay's version, and it runs in
// two places: in that same flush, and the moment someone leaves an encrypted workspace
// (DocumentManager.setActiveWorkspaceId), because the relay lets a member reach any workspace they
// belong to without moving the server session first. Leaving one on a bad connection used to strand
// its edits on the device until it was opened again.
//
// What it sends, and when it says so:
//   - Only rooms marked as holding unsent edits (roomOfflineEditMarkers.ts). Each relay connection is
//     its own socket, and the room marks are written in the one place an unsent edit is recorded,
//     together with the workspace's, so a workspace with no marked rooms owes nothing.
//   - A room's mark clears on the relay's acknowledgement, which is evidence: the relay acknowledges
//     every update it stores. The workspace's mark clears only once every room's has.
//   - A copy is connected only once it has loaded in full, so what the relay acknowledges is
//     everything this device holds. A room still open in memory (a workspace left this session keeps
//     its copies) uses that copy, the freshest; any other gets a temporary one from storage. One whose
//     storage can't be read isn't connected and stays marked.
//   - A refusal (not a member any more, the note was deleted) leaves the mark, so when the workspace
//     is next opened the note stays visible with those edits rather than vanishing with them.
//   - The deadline only bounds how long connections stay open. Anything not acknowledged by then
//     stays marked for the next flush, so a slow link delays edits and never loses them.

import type * as Y from 'yjs';

export interface FlushConnection {
	on(event: 'confirmed' | 'connection-close', listener: (value: any) => void): void;
	destroy(): void;
}

export interface FlushStorage {
	/** 'loaded' once the copy has loaded in full, 'failed' if it can't be read. */
	loaded: Promise<'loaded' | 'failed'>;
	destroy(): void;
}

export interface EncryptedWorkspaceFlushDeps {
	/** Every room marked as holding unsent edits, in any workspace. */
	roomsWithUnsentEdits(): string[];
	clearRoomMark(roomName: string): void;
	clearWorkspaceMark(workspaceId: string): void;
	/**
	 * The room's copy open in memory, if any: its doc, a promise for when it finished loading, and
	 * whether a live connection already serves it (the workspace was opened again).
	 */
	openCopy(roomName: string): { doc: Y.Doc; ready: Promise<unknown> | null; connected: boolean } | null;
	/** A temporary copy of the room from this device's storage. */
	newCopy(roomName: string): { doc: Y.Doc; storage: FlushStorage };
	/** A relay connection for the room on this doc, connecting straight away. */
	connect(roomName: string, doc: Y.Doc): FlushConnection;
}

export interface FlushResult {
	/** Marked rooms found in the workspace. */
	rooms: number;
	/** Of those, acknowledged by the relay. */
	sent: number;
}

/** Sends a workspace's marked rooms. Never throws: a room that fails stays marked. */
export async function flushEncryptedWorkspace(workspaceId: string, timeoutMs: number, deps: EncryptedWorkspaceFlushDeps): Promise<FlushResult> {
	const prefix = `${workspaceId.toLowerCase()}:`;
	const rooms = deps.roomsWithUnsentEdits().filter((roomName) => roomName.toLowerCase().startsWith(prefix));
	if (rooms.length === 0) {
		deps.clearWorkspaceMark(workspaceId);
		return { rooms: 0, sent: 0 };
	}
	let timer: ReturnType<typeof setTimeout> | undefined;
	const deadline = new Promise<'timeout'>((resolve) => {
		timer = setTimeout(() => resolve('timeout'), timeoutMs);
	});
	try {
		const sent = await Promise.all(
			rooms.map((roomName) =>
				flushRoom(roomName, deadline, deps).catch((error) => {
					console.warn(`[e2ee] could not send ${roomName} in the background; it stays marked`, error);
					return false;
				})
			)
		);
		if (sent.every(Boolean)) deps.clearWorkspaceMark(workspaceId);
		return { rooms: rooms.length, sent: sent.filter(Boolean).length };
	} finally {
		clearTimeout(timer);
	}
}

async function flushRoom(roomName: string, deadline: Promise<'timeout'>, deps: EncryptedWorkspaceFlushDeps): Promise<boolean> {
	let doc: Y.Doc;
	let temporary: { doc: Y.Doc; storage: FlushStorage } | null = null;
	const open = deps.openCopy(roomName);
	if (open) {
		// Its own live connection sends it.
		if (open.connected) return false;
		if (open.ready) {
			const loaded = await Promise.race([open.ready.then(() => 'loaded' as const, () => 'failed' as const), deadline]);
			if (loaded !== 'loaded') return false;
		}
		doc = open.doc;
	} else {
		temporary = deps.newCopy(roomName);
		doc = temporary.doc;
		const loaded = await Promise.race([temporary.storage.loaded, deadline]);
		if (loaded !== 'loaded') {
			temporary.storage.destroy();
			doc.destroy();
			return false;
		}
	}
	const connection = deps.connect(roomName, doc);
	try {
		const outcome = await Promise.race([
			new Promise<'confirmed' | 'refused'>((resolve) => {
				connection.on('confirmed', () => resolve('confirmed'));
				connection.on('connection-close', (event: { code?: number | null } | undefined) => {
					if (event?.code === 1008) resolve('refused');
				});
			}),
			deadline,
		]);
		if (outcome !== 'confirmed') return false;
		deps.clearRoomMark(roomName);
		return true;
	} finally {
		connection.destroy();
		if (temporary) {
			temporary.storage.destroy();
			doc.destroy();
		}
	}
}

/** 'loaded' once a y-indexeddb-shaped store has loaded, 'failed' if it reports it can't be read (yIndexeddb.ts). */
export function whenStorageLoaded(storage: { synced?: boolean; on(event: string, f: (...args: any[]) => void): void; off(event: string, f: (...args: any[]) => void): void }): Promise<'loaded' | 'failed'> {
	if (storage.synced === true) return Promise.resolve('loaded');
	return new Promise((resolve) => {
		const finish = (outcome: 'loaded' | 'failed'): void => {
			storage.off('synced', onSynced);
			storage.off('error', onError);
			resolve(outcome);
		};
		const onSynced = (): void => finish('loaded');
		const onError = (): void => finish('failed');
		storage.on('synced', onSynced);
		storage.on('error', onError);
	});
}
