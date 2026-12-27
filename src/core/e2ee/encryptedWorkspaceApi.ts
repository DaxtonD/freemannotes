// Talking to the server about encrypted workspaces (server/e2eeRouter.js, server/workspaceRouter.js).
//
// Making one is a single request: the workspace and its keys together (decision 32). The keys are
// made and stored on this device first (workspaceKeys.ts), so whatever happens to the request the
// device can carry on: an unreachable server means "queue it", and a replay of the same workspace
// id sends the same key again (decision 33, 40).

import { fetchWithTimeout } from '../network';
import type { KeyStore } from './keyStore';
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
	/** The server holds a different identity for this person; the one made here was thrown away. */
	| { kind: 'identity-exists' }
	/** This device has no keys for this person any more (signed out since it was queued). */
	| { kind: 'no-keys' }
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
}): Promise<EncryptedCreateOutcome> {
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
		await discardUnconfirmedSetup(args.store, args.userId);
		return { kind: 'identity-exists' };
	}
	// Refused: the transaction rolled back, so the server keeps nothing of this key. Neither should
	// this device (the next attempt uses a new workspace id).
	await args.store.deleteWorkspaceKeys(args.userId, args.workspaceId.toLowerCase());
	return { kind: 'refused', status: response.status, message: typeof body?.error === 'string' ? body.error : `Request failed (${response.status})` };
}
