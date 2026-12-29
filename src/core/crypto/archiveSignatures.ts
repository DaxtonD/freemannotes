// What a device signs to open again the encrypted workspaces Start over locked (plan decision 63).
//
// Start over keeps the person's old identity in an archive and locks the workspaces it held. Finding
// the old recovery phrase opens the archive's kit, and with it the old identity key. That key signs
// one of two things:
//   - a restore: nothing was set up since, so the old identity simply comes back, devices and all;
//   - a move: encryption was set up afresh since, so the workspaces' keys are wrapped under the new
//     recovery master key and sealed to this device. The CURRENT identity signs the move too: the old
//     phrase alone mustn't be able to put keys into the new identity's workspaces (a removed device
//     still holding the new identity key mustn't either, without the old phrase).
//
// The server checks these before it changes anything: a stolen session has neither key, so it can't
// overwrite a locked workspace's recovery copy with junk. server/e2eeStartOver.js builds the same
// bytes; tests/e2ee-start-over.test.js signs here and verifies there, so the two can't drift apart.

import { type Bytes, encodeFields, utf8 } from './bytes';
import { type IdentityKeyPair, signAs, verifySignature } from './identityKeys';

export type ArchiveRestore = { userId: string; archiveId: string };

export function archiveRestoreMessage(restore: ArchiveRestore): Bytes {
	return encodeFields([
		['user', utf8(restore.userId)],
		['archive', utf8(restore.archiveId)],
	]);
}

export async function signArchiveRestore(oldIdentity: IdentityKeyPair, restore: ArchiveRestore): Promise<Bytes> {
	return signAs(oldIdentity, 'archive-restore', archiveRestoreMessage(restore));
}

export type ArchiveMove = {
	userId: string;
	archiveId: string;
	/** The current identity's recovery generation, which `recoveryWrap` is under. */
	generation: number;
	/** This device, which `deviceWrap` is sealed to. */
	fromDeviceKeyId: string;
	/** The identity the workspaces move into: the current one. */
	identityPublicKey: Uint8Array;
	/** Every locked workspace of the archive, each epoch. Ids lowercase, hyphenated. */
	workspaces: ReadonlyArray<{ workspaceId: string; epoch: number; recoveryWrap: Uint8Array; deviceWrap: Uint8Array }>;
};

export function archiveMoveMessage(move: ArchiveMove): Bytes {
	const entries = move.workspaces.map((w) => [`${w.workspaceId}|${w.epoch}`, encodeFields([['recovery', w.recoveryWrap], ['device', w.deviceWrap]])] as const);
	return encodeFields([
		['user', utf8(move.userId)],
		['archive', utf8(move.archiveId)],
		['generation', utf8(String(move.generation))],
		['from-device', utf8(move.fromDeviceKeyId)],
		['identity', move.identityPublicKey],
		['workspaces', encodeFields([...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))],
	]);
}

export async function signArchiveMove(identity: IdentityKeyPair, move: ArchiveMove): Promise<Bytes> {
	return signAs(identity, 'archive-move', archiveMoveMessage(move));
}

export async function verifyArchiveMove(identityPublicKey: Uint8Array, move: ArchiveMove, signature: Uint8Array): Promise<boolean> {
	return verifySignature(identityPublicKey, 'archive-move', archiveMoveMessage(move), signature);
}
