// Talking to the server about encrypted workspaces (server/e2eeRouter.js, server/workspaceRouter.js).
//
// Making one is a single request: the workspace and its keys together (decision 32). The keys are
// made and stored on this device first (workspaceKeys.ts), so whatever happens to the request the
// device can carry on: an unreachable server means "queue it", and a replay of the same workspace
// id sends the same key again (decision 33, 40).

import { fetchWithTimeout } from '../network';
import type { KeyStore } from './keyStore';
import { announceKeysChanged } from './keysHere';
import { createRecoveryChangeApi } from './pairingApi';
import { pickUpRecoveryDelivery, type RecoveryChangeApi } from './recoveryChange';
import { confirmSetup, discardUnconfirmedSetup, PhraseRequiredError, prepareEncryptedWorkspace } from './workspaceKeys';

// Giving up on a request is safe in both directions here: a create that timed out after the server
// made the workspace replays into the same workspace with the same keys. So the wait only decides
// how soon a slow connection falls back to the queue; generous, because the server's work is small.
const CREATE_TIMEOUT_MS = 20000;
const STATUS_TIMEOUT_MS = 10000;

export type OwnEncryptionStatus = { hasIdentity: boolean };

/** Whether the server already holds an identity for the signed-in person. Throws when it can't tell. */
export async function fetchOwnEncryptionStatus(): Promise<OwnEncryptionStatus> {
	const response = await fetchWithTimeout('/api/e2ee/me', {
		credentials: 'include',
		cache: 'no-store',
		timeoutMs: STATUS_TIMEOUT_MS,
		requestName: 'e2ee-me',
	});
	if (!response.ok) throw new Error(`e2ee status: ${response.status}`);
	const body = (await response.json().catch(() => null)) as { identity?: unknown } | null;
	return { hasIdentity: Boolean(body && body.identity) };
}

export type EncryptedCreateOutcome =
	| { kind: 'created'; workspace: Record<string, unknown> }
	/** Offline, or the server can't be reached: the caller queues it; the keys are already here. */
	| { kind: 'unreachable' }
	/**
	 * The server holds a different identity for this person: another device set up first. `kept`: this
	 * device's own keys stay, because a workspace made here offline uses them (this one, when queued,
	 * or another); setting the device up carries those over. Otherwise they were thrown away.
	 */
	| { kind: 'identity-exists'; kept: boolean }
	/** This device has no keys for this person any more (signed out since it was queued). */
	| { kind: 'no-keys' }
	/**
	 * The recovery phrase was changed on another device and this one has no copy of the new key, so
	 * it can't make the workspace's recovery copy. Nothing was made; this device keeps the key.
	 */
	| { kind: 'recovery-changed' }
	| { kind: 'refused'; status: number; message: string };

function isOffline(): boolean {
	return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/**
 * Makes `workspaceId` an encrypted workspace called `name`: keys first, on this device, then the
 * request. Used both from the New workspace screen and when the offline queue replays.
 */
export async function sendEncryptedCreate(args: {
	store: KeyStore;
	userId: string;
	workspaceId: string;
	name: string;
	appDeviceId: string;
	phraseWords?: readonly string[] | null;
	onProgress?: (fraction: number) => void;
	/**
	 * Replayed from the offline queue: the workspace has been in use here, its notes are under this
	 * key, so a refusal must never throw the key away.
	 */
	queued?: boolean;
	/** For tests: the calls that pick up a new recovery key. */
	recoveryApi?: RecoveryChangeApi;
}, retried = false): Promise<EncryptedCreateOutcome> {
	let payload;
	try {
		payload = await prepareEncryptedWorkspace({
			store: args.store,
			userId: args.userId,
			workspaceId: args.workspaceId,
			appDeviceId: args.appDeviceId,
			phraseWords: args.phraseWords,
			onProgress: args.onProgress,
		});
	} catch (error) {
		if (error instanceof PhraseRequiredError) return { kind: 'no-keys' };
		throw error;
	}
	if (isOffline()) return { kind: 'unreachable' };

	let response: Response;
	try {
		response = await fetchWithTimeout('/api/workspaces', {
			method: 'POST',
			credentials: 'include',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ id: args.workspaceId, name: args.name, encrypted: true, e2ee: payload }),
			timeoutMs: CREATE_TIMEOUT_MS,
			requestName: 'workspace-create-encrypted',
		});
	} catch {
		return { kind: 'unreachable' };
	}
	const body = (await response.json().catch(() => null)) as { workspace?: Record<string, unknown>; error?: unknown; code?: unknown } | null;
	if (response.ok && body?.workspace) {
		if (payload.setup) await confirmSetup(args.store, args.userId);
		return { kind: 'created', workspace: body.workspace };
	}
	if (response.status === 502 || response.status === 503 || response.status === 504) return { kind: 'unreachable' };
	if (response.status === 409 && body?.code === 'E2EE_IDENTITY_EXISTS') {
		// Another device set up first. A queued workspace is in use here: its notes are under this key,
		// and throwing the keys away would leave them unreadable for good. One made just now isn't: its
		// key goes, and the setup with it unless another workspace made here offline still uses it.
		if (args.queued) return { kind: 'identity-exists', kept: true };
		await args.store.deleteWorkspaceKeys(args.userId, args.workspaceId.toLowerCase());
		const discarded = await discardUnconfirmedSetup(args.store, args.userId);
		if (discarded) announceKeysChanged();
		return { kind: 'identity-exists', kept: !discarded };
	}
	if (response.status === 409 && body?.code === 'E2EE_RECOVERY_CHANGED') {
		// A new phrase was made on another device: its key is waiting for this one. Pick it up and send
		// again, once; the workspace key stays the same, only its recovery copy is wrapped anew.
		let picked: string;
		try {
			picked = await pickUpRecoveryDelivery({ store: args.store, api: args.recoveryApi ?? createRecoveryChangeApi(), userId: args.userId });
		} catch {
			return { kind: 'unreachable' };
		}
		if (picked === 'picked-up' && !retried) return sendEncryptedCreate(args, true);
		// Made just now and never used: nothing to keep. Queued: in use here, keep it.
		if (!args.queued) await args.store.deleteWorkspaceKeys(args.userId, args.workspaceId.toLowerCase());
		return { kind: 'recovery-changed' };
	}
	if (args.queued) {
		// In use here already: keep the key, and with it every note written under it. It stays queued.
		return { kind: 'refused', status: response.status, message: typeof body?.error === 'string' ? body.error : `Request failed (${response.status})` };
	}
	// Refused: the transaction rolled back, so the server keeps nothing of this key. Neither should
	// this device (the next attempt uses a new workspace id).
	await args.store.deleteWorkspaceKeys(args.userId, args.workspaceId.toLowerCase());
	return { kind: 'refused', status: response.status, message: typeof body?.error === 'string' ? body.error : `Request failed (${response.status})` };
}
