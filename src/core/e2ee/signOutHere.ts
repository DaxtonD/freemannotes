// Signing out, chosen, with encrypted workspaces on this device (encrypted-workspaces-plan.md phase 5,
// decision 52, canvas board 5). It takes them off the device: their notes, their keys, and every copy
// of their titles kept for drawing the grid fast. So before it does, the screen says what goes, and
// what hasn't been sent: the server can't rebuild an encrypted note, so an unsent change exists
// nowhere else.
//
// Only a sign-out the person chose goes through here. One nobody chose (the password changed on
// another device, Sign out other devices) removes nothing: the workspaces stay, locked, and what was
// waiting goes when the same person signs back in. A device removed in Preferences > Encryption is
// the exception, handled where that's noticed (useDeviceChecks).
//
// Kept on purpose: encrypted notes' trash states waiting to be sent (encryptedTrashReporter.ts), so
// the server still learns when a note was trashed and can auto-delete it.

import { deviceRelaySyncStateStore } from '../encryptedRelay/relaySyncStateStore';
import { clearNoteOrderSnapshot, readNoteOrderSnapshot } from '../noteOrderSnapshot';
import { readRoomsWithOfflineEdits } from '../roomOfflineEditMarkers';
import { forgetShareDestination, readShareDestinations } from '../shareDestinations';
import { clearWorkspaceRenderSnapshot, readWorkspaceRenderSnapshot } from '../workspaceRenderSnapshot';
import { readPendingWorkspaceMutations, removePendingWorkspaceMutation } from '../workspaceMetadataStore';
import { toHex } from '../crypto/bytes';
import type { KeyStore } from './keyStore';
import { removeEncryptionKeysHere, deviceKeyIdHere } from './workspaceKeys';
import { encryptedWorkspacesHere, forgetEncryptedWorkspacesHere } from './encryptedWorkspaceSet';

/** A note list, a collection list and a label list per workspace: the rooms that aren't notes. */
const REGISTRY_ROOMS = ['__notes_registry__', '__collections_registry__', '__labels_registry__'];

export type UnsentEncryptedChange =
	/** A note with changes the server hasn't had. `title` from this device's last drawing of the grid, if any. */
	| { kind: 'note'; workspaceId: string; roomName: string; title: string | null }
	/** Notes added, removed or reordered, or collections and labels changed. */
	| { kind: 'note-list'; workspaceId: string }
	/** An encrypted workspace made offline and not sent yet. */
	| { kind: 'workspace'; workspaceId: string; name: string | null };

function canonical(ids: readonly string[]): Set<string> {
	return new Set(ids.map((id) => String(id || '').trim().toLowerCase()).filter(Boolean));
}

function splitRoom(roomName: string): { workspaceId: string; docId: string } | null {
	const colon = roomName.indexOf(':');
	if (colon <= 0) return null;
	return { workspaceId: roomName.slice(0, colon).toLowerCase(), docId: roomName.slice(colon + 1) };
}

/** Encrypted workspaces made offline and still waiting to be sent from this device. */
async function queuedEncryptedCreates(userId: string, deviceId: string) {
	const pending = await readPendingWorkspaceMutations(userId, deviceId).catch(() => []);
	return pending.filter((mutation) => mutation.kind === 'create' && mutation.encrypted);
}

/** What signing out now would lose, encrypted workspaces only. Empty: everything is on the server. */
export async function findUnsentEncryptedChanges(args: { userId: string; deviceId: string; encryptedWorkspaceIds: readonly string[] }): Promise<UnsentEncryptedChange[]> {
	// The same workspaces the removal takes: the device's list counts as well as the server's.
	const encrypted = canonical([...args.encryptedWorkspaceIds, ...encryptedWorkspacesHere(args.userId)]);
	const changes: UnsentEncryptedChange[] = [];
	const queued = await queuedEncryptedCreates(args.userId, args.deviceId);
	for (const mutation of queued) {
		const workspaceId = mutation.workspaceId.toLowerCase();
		encrypted.add(workspaceId);
		changes.push({ kind: 'workspace', workspaceId, name: mutation.workspaceName });
	}
	const listsSeen = new Set<string>();
	const titles = new Map<string, Map<string, string>>();
	const titleOf = (workspaceId: string, noteId: string): string | null => {
		if (!titles.has(workspaceId)) {
			const notes = readWorkspaceRenderSnapshot(workspaceId)?.notes ?? [];
			titles.set(workspaceId, new Map(notes.map((note) => [note.id, note.title])));
		}
		return titles.get(workspaceId)?.get(noteId)?.trim() || null;
	};
	for (const roomName of readRoomsWithOfflineEdits()) {
		const room = splitRoom(roomName);
		if (!room || !encrypted.has(room.workspaceId)) continue;
		// A workspace not sent yet loses everything in it anyway: it's listed once, as itself.
		if (queued.some((mutation) => mutation.workspaceId.toLowerCase() === room.workspaceId)) continue;
		if (REGISTRY_ROOMS.includes(room.docId)) {
			if (listsSeen.has(room.workspaceId)) continue;
			listsSeen.add(room.workspaceId);
			changes.push({ kind: 'note-list', workspaceId: room.workspaceId });
			continue;
		}
		changes.push({ kind: 'note', workspaceId: room.workspaceId, roomName, title: titleOf(room.workspaceId, room.docId) });
	}
	return changes;
}

/**
 * Every localStorage entry named after one of these workspaces: the grid's layout cache (note ids and
 * heights), a shared-notes cache, and whatever a later feature keys by workspace. Found by the browser
 * run; a sweep by name can't be forgotten the way a list of caches can. The trash states waiting to be
 * sent are named after the person, not a workspace, so they stay, as they should. Run again once the
 * sign-out has happened (useEncryptedSignOut), since the grid saves its layout as it redraws.
 */
export function sweepWorkspaceEntries(workspaceIds: readonly string[]): void {
	const ids = [...canonical(workspaceIds)];
	const local = typeof window !== 'undefined' ? window.localStorage : null;
	if (!local || ids.length === 0) return;
	const names: string[] = [];
	for (let index = 0; index < local.length; index += 1) {
		const key = local.key(index);
		if (key && ids.some((workspaceId) => key.toLowerCase().includes(workspaceId))) names.push(key);
	}
	for (const key of names) local.removeItem(key);
}

/** What removing needs of DocumentManager, so tests can stand in for it. */
export type LocalRoomRemover = { removeLocalWorkspaceData(workspaceIds: readonly string[], knownRoomNames?: readonly string[]): Promise<void> };

/**
 * Takes the person's encrypted workspaces off this device. Every step runs even if one before it
 * failed (a half-done removal is worse than a whole one), the notes and titles first and the keys
 * last. Online, this device is also removed from the person's devices on the server first, so their
 * other devices stop saying it has the keys and nothing more is sealed to it; `removeDeviceOnServer`
 * is told this device's key id. Offline it can't be, and stays listed until removed there by hand.
 */
export async function removeEncryptedWorkspacesHere(args: {
	store: KeyStore;
	rooms: LocalRoomRemover;
	userId: string;
	deviceId: string;
	encryptedWorkspaceIds: readonly string[];
	removeDeviceOnServer: ((deviceKeyId: string) => Promise<unknown>) | null;
	/** Every room's place in the relay log (one database); the device's own unless a test passes one. */
	relayPositions?: { clear(): Promise<void> };
}): Promise<{ removedOnServer: boolean; removedWorkspaceIds: string[] }> {
	const failures: unknown[] = [];
	const attempt = async (work: () => Promise<unknown> | unknown) => {
		try {
			await work();
		} catch (error) {
			failures.push(error);
		}
	};

	let removedOnServer = false;
	if (args.removeDeviceOnServer) {
		const keyId = await deviceKeyIdHere(args.store, args.userId).catch(() => null);
		if (keyId) {
			await attempt(async () => {
				await args.removeDeviceOnServer!(toHex(keyId));
				removedOnServer = true;
			});
		}
	}

	// What the device knows, not only what the server's list says: a workspace the person was
	// taken out of, or one deleted elsewhere, is gone from that list but its notes and titles are
	// still here. So the device's own list and every workspace it holds a key for come off too.
	const workspaceIds = canonical(args.encryptedWorkspaceIds);
	for (const workspaceId of encryptedWorkspacesHere(args.userId)) workspaceIds.add(workspaceId);
	const withKeys = await args.store.listWorkspaceIds(args.userId).catch(() => [] as string[]);
	for (const workspaceId of withKeys) workspaceIds.add(workspaceId.toLowerCase());
	const queued = await queuedEncryptedCreates(args.userId, args.deviceId);
	for (const mutation of queued) workspaceIds.add(mutation.workspaceId.toLowerCase());
	const ids = [...workspaceIds];

	// The names a browser that can't list its databases still lets us delete.
	const known: string[] = [];
	for (const workspaceId of ids) {
		for (const registry of REGISTRY_ROOMS) known.push(`${workspaceId}:${registry}`);
		const snapshotIds = readWorkspaceRenderSnapshot(workspaceId)?.orderedIds ?? [];
		for (const noteId of new Set([...readNoteOrderSnapshot(workspaceId), ...snapshotIds])) known.push(`${workspaceId}:${noteId}`);
	}
	await attempt(() => args.rooms.removeLocalWorkspaceData(ids, known));
	// One database for every room's place in the relay log; forgetting them is always safe.
	await attempt(() => (args.relayPositions ?? deviceRelaySyncStateStore()).clear());
	for (const workspaceId of ids) {
		await attempt(() => clearWorkspaceRenderSnapshot(workspaceId));
		await attempt(() => clearNoteOrderSnapshot(workspaceId));
	}
	await attempt(() => {
		for (const entry of readShareDestinations(args.userId)) {
			if (workspaceIds.has(String(splitRoom(entry.docId)?.workspaceId || ''))) forgetShareDestination(args.userId, entry.docId);
		}
	});
	for (const mutation of queued) {
		await attempt(() => removePendingWorkspaceMutation({ userId: args.userId, deviceId: args.deviceId, workspaceId: mutation.workspaceId, kind: 'create' }));
	}
	await attempt(() => sweepWorkspaceEntries(ids));
	const failuresBeforeKeys = failures.length;
	await attempt(() => removeEncryptionKeysHere(args.store, args.userId));
	// Off the device's list of encrypted workspaces only once their keys are gone. If that failed,
	// the list still says encrypted, which is the right thing to say about keys still here.
	if (failures.length === failuresBeforeKeys) await attempt(() => forgetEncryptedWorkspacesHere(args.userId, ids));
	if (failures.length > 0) console.warn('[e2ee] signing out: some of the encrypted workspaces\u2019 data could not be removed', failures);
	return { removedOnServer, removedWorkspaceIds: ids };
}
