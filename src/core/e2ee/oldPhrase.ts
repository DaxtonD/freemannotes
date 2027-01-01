// Finding the old recovery phrase after Start over (plan decision 63; server/e2eeStartOver.js).
//
// Start over kept the person's old identity in an archive and locked every encrypted workspace it
// held. The old phrase opens the archive's kit, which gives the old recovery master key, which opens
// the old identity key and each locked workspace's recovery copy. Then one of two things:
//   - nothing was set up since: the old identity is restored on the server (signed with the old
//     identity key), and this device becomes one of its devices with the master key it just opened,
//     exactly as setting up with the phrase does;
//   - encryption was set up afresh since: this device, which must already be one of the NEW identity's
//     devices, wraps each locked workspace's key under the new recovery master key and seals it to
//     itself, and the server moves them all at once (signed with both identity keys).
//
// What makes it safe against the server, which hands over the kit, the identity and the copies:
//   - the kit opens only with the person's own words, the identity key and the copies only with what
//     the kit held (AES-GCM, bound to the person and to each workspace and epoch), and the identity's
//     public half is checked against its private half, so nothing the server swapped in opens;
//   - nothing is sealed to any key the server names: the new wraps go under this device's own master
//     key and to this device's own keys, from its own store.

import { type Bytes, equalBytes, toHex, wipe } from '../crypto/bytes';
import { type KeyDescriptor, sealKeyForDevice, unwrapSecret, wrapSecret } from '../crypto/contentKeys';
import { CryptoFormatError, DecryptionError } from '../crypto/errors';
import { importIdentityKey, type IdentityKeyPair } from '../crypto/identityKeys';
import { openRecoveryKit } from '../crypto/recovery';
import { signArchiveMove, signArchiveRestore } from '../crypto/archiveSignatures';
import { fromBase64Url, toBase64Url } from './base64url';
import { adoptWorkspaceKeys, type BecomeDeviceApi, becomeDevice, generationOf, WrongPhraseError } from './becomeDevice';
import type { KeyStore, StoredPerson } from './keyStore';
import { phraseSecret } from './recoveryPhrase';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type LockedArchive = {
	id: string;
	archivedAt: string;
	identityPublicKey: string;
	identityWrapped: string;
	recoveryKit: string;
	recoveryGeneration: number;
	workspaces: Array<{ workspaceId: string; keys: Array<{ epoch: number; wrapped: string }> }>;
};

/** GET /api/e2ee/archives. */
export type ArchiveListing = { currentIdentity: boolean; archives: LockedArchive[] };

/** The server calls this needs. pairingApi.ts supplies the real ones; tests supply the server's own code. */
export interface ArchiveApi {
	listArchives(): Promise<ArchiveListing>;
	/** POST /api/e2ee/archives/:id/restore. */
	restoreArchive(archiveId: string, body: { signature: string }): Promise<{ workspaceIds: string[] }>;
	/** POST /api/e2ee/archives/:id/move. */
	moveArchive(archiveId: string, body: unknown): Promise<{ workspaceIds: string[] }>;
}

/** Nothing is locked: there's nothing for the words to open. */
export class NothingLockedError extends Error {
	constructor() {
		super('nothing is locked');
		this.name = 'NothingLockedError';
	}
}

/**
 * Encryption was set up afresh since the start over, and this device isn't one of the new keys'
 * devices: it has nothing to move the workspaces into. Set it up first, then come back.
 */
export class SetUpThisDeviceFirstError extends Error {
	constructor() {
		super('set this device up for your encrypted workspaces first');
		this.name = 'SetUpThisDeviceFirstError';
	}
}

/** This device missed a new recovery phrase made elsewhere: it must type that one first. */
export class RecoveryNotCurrentError extends Error {
	constructor() {
		super('this device has an older recovery key than your current one');
		this.name = 'RecoveryNotCurrentError';
	}
}

/**
 * This device holds keys of the person's that are neither the current ones nor the ones these words
 * open (left from an earlier start over). Use another device for these words.
 */
export class OtherKeysHereError extends Error {
	constructor() {
		super('this device holds other keys of yours');
		this.name = 'OtherKeysHereError';
	}
}

function workspaceKeyDescriptor(workspaceId: string, epoch: number): KeyDescriptor {
	return { purpose: 'workspace-key', scopeId: workspaceId, epoch };
}

function identityOf(person: StoredPerson): IdentityKeyPair {
	return { privateKey: person.identityPrivateKey, publicKey: person.identityPublicKey };
}

/** The workspace ids an archive holds, in their one spelling; anything else stops everything. */
function workspacesOf(archive: LockedArchive): LockedArchive['workspaces'] {
	return archive.workspaces.map((workspace) => {
		const workspaceId = String(workspace.workspaceId || '');
		if (!UUID.test(workspaceId)) throw new CryptoFormatError('locked workspace: not a workspace id');
		return { workspaceId, keys: workspace.keys };
	});
}

/** The workspaces locked under any archive, for screens and for leaving them out of a new phrase. */
export function lockedWorkspaceIdsOf(listing: ArchiveListing): string[] {
	return listing.archives.flatMap((archive) => archive.workspaces.map((workspace) => String(workspace.workspaceId || '').toLowerCase()));
}

/**
 * Opens the encrypted workspaces Start over locked, with the old recovery phrase. Tries the words
 * against each archive's kit (a second or two each, in the worker); the one they open is the one
 * handled. Returns the workspaces now open. Throws WrongPhraseError when the words open none,
 * SetUpThisDeviceFirstError / RecoveryNotCurrentError before anything is stretched when this device
 * can't do a move, and the server's refusals as they come.
 */
export async function openLockedWithPhrase(args: {
	store: KeyStore;
	api: ArchiveApi & BecomeDeviceApi;
	userId: string;
	appDeviceId: string;
	words: readonly string[];
	onProgress?: (fraction: number) => void;
}): Promise<{ way: 'restored' | 'moved'; workspaceIds: string[] }> {
	const listing = await args.api.listArchives();
	if (listing.archives.length === 0) throw new NothingLockedError();
	const person = await args.store.getPerson(args.userId);

	// A move needs this device to be one of the current keys' devices, on the current phrase: asked
	// before the words are stretched, so the person isn't kept waiting to be told.
	let generation = 0;
	if (listing.currentIdentity) {
		if (!person || person.pendingSetup) throw new SetUpThisDeviceFirstError();
		const me = await args.api.readOwnKeys();
		if (!me.identity || !equalBytes(person.identityPublicKey, fromBase64Url(me.identity.identityPublicKey))) throw new SetUpThisDeviceFirstError();
		generation = generationOf(me.identity.recoveryGeneration);
		if ((person.recoveryGeneration ?? 0) !== generation) throw new RecoveryNotCurrentError();
	}

	let opened: { archive: LockedArchive; rmk: Bytes } | null = null;
	for (const archive of listing.archives) {
		try {
			const rmk = await openRecoveryKit({ kit: fromBase64Url(archive.recoveryKit), passphrase: phraseSecret(args.words), userId: args.userId, onProgress: args.onProgress });
			opened = { archive, rmk };
			break;
		} catch (error) {
			if (!(error instanceof DecryptionError)) throw error;
		}
	}
	if (!opened) throw new WrongPhraseError();
	const { archive, rmk: oldRmk } = opened;

	try {
		const oldPublicKey = fromBase64Url(archive.identityPublicKey);
		// Throws DecryptionError on a row the server changed: nothing has been sent.
		const pkcs8 = await unwrapSecret(oldRmk, fromBase64Url(archive.identityWrapped), { purpose: 'identity-key', scopeId: args.userId, epoch: 0 });
		let oldIdentity: IdentityKeyPair;
		try {
			oldIdentity = await importIdentityKey(pkcs8, oldPublicKey, false);
		} finally {
			wipe(pkcs8);
		}

		if (!listing.currentIdentity) {
			// Keys this device kept from some other start (a second start over): setting it up again would
			// mean throwing them away, which nothing here does. Asked before the server changes anything.
			if (person && !person.pendingSetup && !equalBytes(person.identityPublicKey, oldPublicKey)) throw new OtherKeysHereError();
			const signature = await signArchiveRestore(oldIdentity, { userId: args.userId, archiveId: archive.id });
			const restored = await args.api.restoreArchive(archive.id, { signature: toBase64Url(signature) });
			const workspaceIds = restored.workspaceIds.map((id) => String(id).toLowerCase());
			if (person && !person.pendingSetup && equalBytes(person.identityPublicKey, oldPublicKey)) {
				// A device that kept the old keys: it's one of the restored devices again already.
				await adoptWorkspaceKeys({ store: args.store, api: args.api, userId: args.userId, workspaceIds });
			} else {
				await becomeDevice({
					store: args.store,
					api: args.api,
					userId: args.userId,
					appDeviceId: args.appDeviceId,
					recoveryMasterKey: oldRmk,
					expectedIdentityPublicKey: oldPublicKey,
					workspaceIds,
				});
			}
			return { way: 'restored', workspaceIds };
		}

		// A move, into the keys this device holds (checked above, so `person` is set).
		const current = person as StoredPerson;
		const deviceKeyId = toHex(current.device.keyId);
		const workspaces: Array<{ workspaceId: string; epoch: number; recoveryWrap: Bytes; deviceWrap: Bytes }> = [];
		for (const { workspaceId, keys } of workspacesOf(archive)) {
			for (const key of keys) {
				const epoch = key.epoch;
				if (!Number.isSafeInteger(epoch) || epoch < 0) throw new CryptoFormatError('locked workspace: not an epoch');
				const descriptor = workspaceKeyDescriptor(workspaceId, epoch);
				const workspaceKey = await unwrapSecret(oldRmk, fromBase64Url(key.wrapped), descriptor);
				try {
					workspaces.push({
						workspaceId,
						epoch,
						recoveryWrap: await wrapSecret(current.recoveryMasterKey, workspaceKey, descriptor),
						deviceWrap: await sealKeyForDevice({
							secret: workspaceKey,
							descriptor,
							recipient: { userId: args.userId, identityPublicKey: current.identityPublicKey, encodedDeviceKeys: current.device.encoded, deviceSignature: current.device.signature },
							sender: identityOf(current),
						}),
					});
				} finally {
					wipe(workspaceKey);
				}
			}
		}
		const move = { userId: args.userId, archiveId: archive.id, generation, fromDeviceKeyId: deviceKeyId, identityPublicKey: current.identityPublicKey, workspaces };
		const body = {
			generation,
			fromDeviceKeyId: deviceKeyId,
			workspaces: workspaces.map((w) => ({ workspaceId: w.workspaceId, epoch: w.epoch, recoveryWrap: toBase64Url(w.recoveryWrap), deviceWrap: toBase64Url(w.deviceWrap) })),
			oldSignature: toBase64Url(await signArchiveMove(oldIdentity, move)),
			signature: toBase64Url(await signArchiveMove(identityOf(current), move)),
		};
		const moved = await args.api.moveArchive(archive.id, body);
		// Kept here only once the server has them: until then the workspace is still locked.
		for (const w of workspaces) {
			await args.store.putWorkspaceKey({ userId: args.userId, workspaceId: w.workspaceId, epoch: w.epoch, sealed: w.deviceWrap, senderUserId: args.userId });
		}
		return { way: 'moved', workspaceIds: moved.workspaceIds.map((id) => String(id).toLowerCase()) };
	} finally {
		wipe(oldRmk);
	}
}
