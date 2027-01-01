// What DocumentManager asks for when it connects an encrypted room: the room's key and this device's
// writer id (EncryptedRoomConnection's EncryptedRoomKeys). Kept out of DocumentManager so that file
// knows nothing about where keys live.

import type { EncryptedRoomKeys } from '../encryptedRelay/EncryptedRoomConnection';
import { adoptWorkspaceKeys, type BecomeDeviceApi } from './becomeDevice';
import type { KeyStore } from './keyStore';
import { deriveRoomKey, deviceKeyIdHere, openWorkspaceKey } from './workspaceKeys';

/** Rooms are `<workspaceId>:<noteId>`; anything else has no workspace key. */
function workspaceOf(roomName: string): string | null {
	const separator = roomName.indexOf(':');
	if (separator <= 0 || roomName.startsWith('markup:')) return null;
	return roomName.slice(0, separator);
}

/**
 * `api`, when given, lets a device that holds this person's keys pick up a workspace made on another
 * of their devices since: its recovery copy is opened with the master key and sealed to this device,
 * once (becomeDevice.ts, adoptWorkspaceKeys). Without it, or offline, the room waits for a key as
 * before, and the next connect tries again. Every room of one workspace shares one attempt.
 */
export function createRoomKeyResolver(store: KeyStore, userId: string, api?: BecomeDeviceApi): (roomName: string) => Promise<EncryptedRoomKeys | null> {
	const adopting = new Map<string, Promise<void>>();
	const adopt = (workspaceId: string): Promise<void> => {
		let attempt = adopting.get(workspaceId);
		if (!attempt) {
			attempt = adoptWorkspaceKeys({ store, api: api as BecomeDeviceApi, userId, workspaceIds: [workspaceId] })
				.then(() => undefined, (error) => console.warn(`[e2ee] couldn't pick up the key for ${workspaceId} yet`, error))
				.finally(() => adopting.delete(workspaceId));
			adopting.set(workspaceId, attempt);
		}
		return attempt;
	};

	return async (roomName) => {
		const workspaceId = workspaceOf(roomName);
		if (!workspaceId) return null;
		let [workspaceKey, writerKeyId] = await Promise.all([openWorkspaceKey(store, userId, workspaceId), deviceKeyIdHere(store, userId)]);
		if (!writerKeyId) return null;
		if (!workspaceKey && api) {
			await adopt(workspaceId);
			workspaceKey = await openWorkspaceKey(store, userId, workspaceId);
		}
		if (!workspaceKey) return null;
		return { roomKey: await deriveRoomKey(workspaceKey, workspaceId, roomName, 0), writerKeyId, epoch: 0 };
	};
}
