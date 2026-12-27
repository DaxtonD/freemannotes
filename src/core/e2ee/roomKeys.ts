// What DocumentManager asks for when it connects an encrypted room: the room's key and this device's
// writer id (EncryptedRoomConnection's EncryptedRoomKeys). Kept out of DocumentManager so that file
// knows nothing about where keys live.

import type { EncryptedRoomKeys } from '../encryptedRelay/EncryptedRoomConnection';
import type { KeyStore } from './keyStore';
import { deriveRoomKey, deviceKeyIdHere, openWorkspaceKey } from './workspaceKeys';

/** Rooms are `<workspaceId>:<noteId>`; anything else has no workspace key. */
function workspaceOf(roomName: string): string | null {
	const separator = roomName.indexOf(':');
	if (separator <= 0 || roomName.startsWith('markup:')) return null;
	return roomName.slice(0, separator);
}

export function createRoomKeyResolver(store: KeyStore, userId: string): (roomName: string) => Promise<EncryptedRoomKeys | null> {
	return async (roomName) => {
		const workspaceId = workspaceOf(roomName);
		if (!workspaceId) return null;
		const [workspaceKey, writerKeyId] = await Promise.all([openWorkspaceKey(store, userId, workspaceId), deviceKeyIdHere(store, userId)]);
		if (!workspaceKey || !writerKeyId) return null;
		return { roomKey: await deriveRoomKey(workspaceKey, workspaceId, roomName, 0), writerKeyId, epoch: 0 };
	};
}
