// The device's side of the server routes for checking two of your devices (server/e2eeRouter.js,
// server/e2eePairing.js; encrypted-workspaces-plan.md decisions 46-50), the four calls
// becomeDevice.ts makes once a check is through, and the two for passkeys' copies of the keys.
//
// The server here is a broker: it passes the check's messages between the two devices in order and
// can't use any of them. Nothing in this file reads a message either: the ceremony does
// (src/core/crypto/ceremony.ts, driven by pairingFlow.ts). Every body that holds bytes is base64url,
// as the server sends it.
//
// Two kinds of failure, kept apart because the screens say different things about them: the server
// couldn't be reached (PairingUnreachableError: nothing is known to have changed, try again), or it
// answered no (PairingRequestError, with the server's code: E2EE_PAIRING_TAKEN, E2EE_PAIRING_GONE,
// E2EE_PAIRING_RATE_LIMITED and so on). A gateway error counts as unreachable.

import { fetchWithTimeout } from '../network';
import { type BecomeDeviceApi, generationOf } from './becomeDevice';
import type { DeviceRecord } from './deviceRemoval';
import { type ArchiveApi, type LockedArchive, lockedWorkspaceIdsOf } from './oldPhrase';
import type { PasskeyCopyApi } from './passkeyCopy';
import type { RecoveryChangeApi } from './recoveryChange';

// A check is a handful of small requests a person is watching, so a wait has to end in something
// they can act on. Long enough for a slow phone connection to get a few hundred bytes through; a
// timeout is reported as unreachable, and every call here is safe to try again.
const REQUEST_TIMEOUT_MS = 15000;

export type PairingSide = 'joiner' | 'holder';
export type PairingMessageType = 'commit' | 'key' | 'reveal' | 'encapsulation' | 'confirm' | 'handover' | 'done';
export type PairingStatus = 'waiting' | 'answering' | 'done' | 'aborted';

export type PairingMessage = { seq: number; side: PairingSide; type: PairingMessageType; body: string };
// 'person' is checking someone else in to an encrypted workspace (personCheckFlow.ts); everything here is 'own-device'.
export type PairingSession = { sessionId: string; purpose: 'own-device' | 'person'; keyHolderUserId: string; joinerUserId: string };
/** A request from another of your devices that nobody has answered yet. */
export type PairingRequest = { sessionId: string; label: string; appDeviceId: string; createdAt: string; expiresAt: string };

/** The server answered no. `code` is its reason, for the screen to pick words by. */
export class PairingRequestError extends Error {
	constructor(readonly status: number, readonly code: string | null, message: string) {
		super(message);
		this.name = 'PairingRequestError';
	}
}

/** The server couldn't be reached, or its gateway couldn't reach it. */
export class PairingUnreachableError extends Error {
	constructor(readonly requestName: string) {
		super(`${requestName}: the server couldn't be reached`);
		this.name = 'PairingUnreachableError';
	}
}

async function call<T>(path: string, init: { method?: 'GET' | 'POST' | 'PUT'; body?: unknown; headers?: Record<string, string>; requestName: string }): Promise<T> {
	let response: Response;
	try {
		response = await fetchWithTimeout(path, {
			method: init.method ?? 'GET',
			credentials: 'include',
			cache: 'no-store',
			headers: { ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }), ...init.headers },
			body: init.body === undefined ? undefined : JSON.stringify(init.body),
			timeoutMs: REQUEST_TIMEOUT_MS,
			requestName: init.requestName,
		});
	} catch {
		throw new PairingUnreachableError(init.requestName);
	}
	if (response.status === 502 || response.status === 503 || response.status === 504) throw new PairingUnreachableError(init.requestName);
	const body = (await response.json().catch(() => null)) as (Record<string, unknown> & { error?: unknown; code?: unknown }) | null;
	if (!response.ok) {
		throw new PairingRequestError(
			response.status,
			typeof body?.code === 'string' ? body.code : null,
			typeof body?.error === 'string' ? body.error : `${init.requestName}: ${response.status}`,
		);
	}
	return body as T;
}

const id = (value: string): string => encodeURIComponent(value);

/** For the other e2ee API modules (personCheckApi.ts): the same errors, timeout and no-store. */
export { call as e2eeCall, id as e2eePathPart };

/** The joiner asks. It picks the session id itself, because the commitment it sends is bound to it. */
export function createPairing(args: { sessionId: string; appDeviceId: string; label: string; commitment: string }): Promise<{ session: PairingSession; token: string; expiresAt: string }> {
	return call('/api/e2ee/pairing', { method: 'POST', body: args, requestName: 'e2ee-pairing-create' });
}

export type OwnKeyDevice = { keyId: string; appDeviceId: string; createdAt: string };

/** This person's devices that hold their keys (not removed), oldest first: who could answer a request. */
export async function listOwnKeyDevices(): Promise<OwnKeyDevice[]> {
	const body = await call<{ devices?: Array<{ keyId?: unknown; appDeviceId?: unknown; createdAt?: unknown; revokedAt?: unknown }> }>('/api/e2ee/me', { requestName: 'e2ee-me-devices' });
	return (Array.isArray(body?.devices) ? body.devices : [])
		.filter((device) => !device.revokedAt)
		.map((device) => ({ keyId: String(device.keyId || ''), appDeviceId: String(device.appDeviceId || ''), createdAt: String(device.createdAt || '') }));
}

/**
 * Every one of the person's devices as the server has them, removed ones included, with the signed
 * removal each removed one carries. Taken at face value by nothing: deviceRemoval.ts checks the
 * signatures against the identity this device holds before anything acts on a removal.
 */
export async function readOwnDevices(): Promise<DeviceRecord[]> {
	const body = await call<{ devices?: Array<{ keyId?: unknown; revokedAt?: unknown; revocationSignature?: unknown }> }>('/api/e2ee/me', { requestName: 'e2ee-me-standing' });
	return (Array.isArray(body?.devices) ? body.devices : []).map((device) => ({
		keyId: String(device.keyId || ''),
		revokedAt: typeof device.revokedAt === 'string' && device.revokedAt ? device.revokedAt : null,
		revocationSignature: typeof device.revocationSignature === 'string' && device.revocationSignature ? device.revocationSignature : null,
	}));
}

/** Requests from your other devices nobody has answered yet, newest first. */
export async function listPairingRequests(): Promise<PairingRequest[]> {
	const body = await call<{ requests?: PairingRequest[] }>('/api/e2ee/pairing', { requestName: 'e2ee-pairing-list' });
	return Array.isArray(body?.requests) ? body.requests : [];
}

/** This device answers as the one with the keys. The first device to answer gets it; any other is told it's taken. */
export function acceptPairing(sessionId: string, deviceKeyId: string): Promise<{ session: PairingSession; token: string; messages: PairingMessage[] }> {
	return call(`/api/e2ee/pairing/${id(sessionId)}/accept`, { method: 'POST', body: { deviceKeyId }, requestName: 'e2ee-pairing-accept' });
}

/** Messages after `after` (a sequence number), and where the check stands. The token travels in a header, never the address. */
/** Why an aborted check stopped (server/e2eePairing.js endPairing). */
// access-changed only ever comes from the server: a person's check stopped because one side can't take part any more.
export type PairingAbortReason = 'cancelled' | 'mismatch' | 'not-me' | 'access-changed';

export type PairingRead = { status: PairingStatus; side: PairingSide; expiresAt: string; messages: PairingMessage[]; abortReason?: PairingAbortReason; session?: PairingSession };

export function readPairingMessages(sessionId: string, token: string, after: number): Promise<PairingRead> {
	return call(`/api/e2ee/pairing/${id(sessionId)}/messages?after=${Math.max(0, Math.floor(after))}`, {
		headers: { 'X-Pairing-Token': token },
		requestName: 'e2ee-pairing-read',
	});
}

/** This side's next message. The server takes them only in the check's order, and only at their exact sizes. */
export function postPairingMessage(sessionId: string, token: string, type: PairingMessageType, body: string): Promise<{ seq: number; status: PairingStatus }> {
	return call(`/api/e2ee/pairing/${id(sessionId)}/messages`, { method: 'POST', body: { token, type, body }, requestName: 'e2ee-pairing-post' });
}

/** End the check. Without a token, only a request nobody has answered can be ended (saying no to it). */
export async function abortPairing(sessionId: string, token?: string, reason: PairingAbortReason = 'cancelled'): Promise<void> {
	await call(`/api/e2ee/pairing/${id(sessionId)}/abort`, { method: 'POST', body: token ? { token, reason } : { reason }, requestName: 'e2ee-pairing-abort' });
}

/**
 * Remove one of your devices: it's sent no keys from then on (decision 49). Needs the removal
 * signed with the person's identity key (decision 55); deviceRemoval.ts's removeOwnDevice signs it.
 */
export async function revokeOwnDevice(deviceKeyId: string, signature: string): Promise<void> {
	await call(`/api/e2ee/devices/${id(deviceKeyId)}/revoke`, { method: 'POST', body: { signature }, requestName: 'e2ee-device-revoke' });
}

/** The passkey copies' two routes (server/e2eeRecovery.js), as passkeyCopy.ts uses them. */
export function createPasskeyCopyApi(): PasskeyCopyApi {
	return {
		async listCopies() {
			const body = await call<{ generation?: unknown; wraps?: unknown }>('/api/e2ee/passkey-wraps', { requestName: 'e2ee-passkey-copies' });
			const copies = Array.isArray(body?.wraps)
				? body.wraps.filter((row): row is { credentialId: string; wrapped: string } =>
					Boolean(row) && typeof (row as { credentialId?: unknown }).credentialId === 'string' && typeof (row as { wrapped?: unknown }).wrapped === 'string')
				: [];
			return { generation: body?.generation === null || body?.generation === undefined ? null : generationOf(body.generation), copies: copies.map(({ credentialId, wrapped }) => ({ credentialId, wrapped })) };
		},
		async putCopy(credentialId, body) {
			await call(`/api/e2ee/passkey-wraps/${id(credentialId)}`, { method: 'PUT', body, requestName: 'e2ee-passkey-copy-put' });
		},
	};
}

type MeDevice = { keyId: string; devicePublicKeys: string; deviceSignature: string; revokedAt: string | null; revocationSignature: string | null };

/** What recoveryChange.ts needs: a new phrase, and picking one up (server/e2eeRecovery.js). */
export function createRecoveryChangeApi(): RecoveryChangeApi {
	const become = createBecomeDeviceApi();
	return {
		async readOwnKeysAndDevices() {
			const body = await call<{ identity?: { identityWrapped: string; recoveryKit: string; recoveryGeneration?: number } | null; devices?: unknown }>('/api/e2ee/me', { requestName: 'e2ee-me' });
			const devices = Array.isArray(body?.devices)
				? body.devices.filter((row): row is MeDevice => {
					const r = row as Partial<MeDevice> | null;
					return Boolean(r) && typeof r!.keyId === 'string' && typeof r!.devicePublicKeys === 'string' && typeof r!.deviceSignature === 'string';
				}).map((row) => ({
					keyId: row.keyId,
					devicePublicKeys: row.devicePublicKeys,
					deviceSignature: row.deviceSignature,
					revokedAt: typeof row.revokedAt === 'string' ? row.revokedAt : null,
					// Checked against the identity here before it counts (deviceRemoval.ts verifiedRemovals).
					revocationSignature: typeof row.revocationSignature === 'string' && row.revocationSignature ? row.revocationSignature : null,
				}))
				: [];
			return { identity: body?.identity ?? null, devices };
		},
		readWorkspaceKeys: become.readWorkspaceKeys,
		async readDelivery(deviceKeyId) {
			const body = await call<{ generation?: unknown; delivery?: { generation?: unknown; sealed?: unknown } | null }>(`/api/e2ee/recovery?device=${id(deviceKeyId)}`, { requestName: 'e2ee-recovery-delivery' });
			const delivery = body?.delivery && typeof body.delivery.sealed === 'string' ? { generation: generationOf(body.delivery.generation), sealed: body.delivery.sealed } : null;
			return { generation: generationOf(body?.generation), delivery };
		},
		async postRecoveryChange(body) {
			const result = await call<{ generation?: unknown }>('/api/e2ee/recovery', { method: 'POST', body, requestName: 'e2ee-recovery-change' });
			return { generation: generationOf(result?.generation) };
		},
		async readLockedWorkspaceIds() {
			return lockedWorkspaceIdsOf(await createArchiveApi().listArchives());
		},
	};
}

/**
 * Start over (server/e2eeStartOver.js, plan decision 63): the person's current keys go and every
 * encrypted workspace of theirs is kept locked under an archive, for the old phrase to open later.
 * Takes the account password. Answers the workspaces it locked.
 */
export async function postStartOver(password: string): Promise<{ archiveId: string | null; archivedAt: string; lockedWorkspaceIds: string[] }> {
	const body = await call<{ archiveId?: unknown; archivedAt?: unknown; lockedWorkspaceIds?: unknown }>('/api/e2ee/start-over', { method: 'POST', body: { password }, requestName: 'e2ee-start-over' });
	return {
		archiveId: typeof body?.archiveId === 'string' ? body.archiveId : null,
		archivedAt: typeof body?.archivedAt === 'string' ? body.archivedAt : new Date().toISOString(),
		lockedWorkspaceIds: idsOf(body?.lockedWorkspaceIds),
	};
}

const idsOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string').map((v) => v.toLowerCase()) : []);

/** What oldPhrase.ts needs: the locked archives, and opening one (restore, or move into the current keys). */
export function createArchiveApi(): ArchiveApi {
	return {
		async listArchives() {
			const body = await call<{ currentIdentity?: unknown; archives?: unknown }>('/api/e2ee/archives', { requestName: 'e2ee-archives' });
			const archives = Array.isArray(body?.archives) ? body.archives.filter(isLockedArchive) : [];
			return { currentIdentity: body?.currentIdentity === true, archives };
		},
		async restoreArchive(archiveId, restoreBody) {
			const body = await call<{ workspaceIds?: unknown }>(`/api/e2ee/archives/${id(archiveId)}/restore`, { method: 'POST', body: restoreBody, requestName: 'e2ee-archive-restore' });
			return { workspaceIds: idsOf(body?.workspaceIds) };
		},
		async moveArchive(archiveId, moveBody) {
			const body = await call<{ workspaceIds?: unknown }>(`/api/e2ee/archives/${id(archiveId)}/move`, { method: 'POST', body: moveBody, requestName: 'e2ee-archive-move' });
			return { workspaceIds: idsOf(body?.workspaceIds) };
		},
	};
}

/** A listed archive in the shape oldPhrase.ts reads; anything else is left out rather than guessed at. */
function isLockedArchive(value: unknown): value is LockedArchive {
	const a = value as Partial<LockedArchive> | null;
	return Boolean(a)
		&& typeof a!.id === 'string'
		&& typeof a!.archivedAt === 'string'
		&& typeof a!.identityPublicKey === 'string'
		&& typeof a!.identityWrapped === 'string'
		&& typeof a!.recoveryKit === 'string'
		&& Number.isSafeInteger(a!.recoveryGeneration)
		&& Array.isArray(a!.workspaces)
		&& a!.workspaces.every((w) => Boolean(w) && typeof w.workspaceId === 'string' && Array.isArray(w.keys)
			&& w.keys.every((k) => Boolean(k) && Number.isSafeInteger(k.epoch) && typeof k.wrapped === 'string'));
}

/** What becomeDevice.ts needs from the server, over these routes. */
export function createBecomeDeviceApi(): BecomeDeviceApi {
	return {
		async readOwnKeys() {
			const body = await call<{ identity?: { identityPublicKey: string; identityWrapped: string; recoveryKit: string; recoveryGeneration?: number } | null }>('/api/e2ee/me', { requestName: 'e2ee-me' });
			return { identity: body?.identity ?? null };
		},
		async registerDevice(body) {
			const result = await call<{ deviceKeyId?: unknown }>('/api/e2ee/devices', { method: 'POST', body, requestName: 'e2ee-device-register' });
			if (typeof result?.deviceKeyId !== 'string') throw new PairingRequestError(500, null, 'e2ee-device-register: no device key id in the answer');
			return { deviceKeyId: result.deviceKeyId };
		},
		async readWorkspaceKeys(workspaceId, deviceKeyId) {
			const body = await call<{ keys?: Array<{ recipient: string; epoch: number; wrapped: string; senderUserId: string }> }>(
				`/api/workspaces/${id(workspaceId)}/e2ee-keys?device=${id(deviceKeyId)}`,
				{ requestName: 'e2ee-workspace-keys' },
			);
			return Array.isArray(body?.keys) ? body.keys : [];
		},
		async addDeviceWrap(workspaceId, body) {
			await call(`/api/workspaces/${id(workspaceId)}/e2ee-keys`, { method: 'POST', body, requestName: 'e2ee-workspace-key-add' });
		},
		// For a key someone else sealed to this device after letting this person in (becomeDevice.ts
		// adoptFromSomeoneElse). The same calls as personCheckApi.ts's, written here so the two files
		// don't import each other.
		async readOwnTrust() {
			const body = await call<{ trust?: Array<{ subjectUserId: string; subjectIdentityKey: string; signature: string; createdAt: string }> }>('/api/e2ee/people/trust', { requestName: 'e2ee-people-trust-read' });
			return Array.isArray(body?.trust) ? body.trust : [];
		},
		async addRecoveryCopy(workspaceId, body) {
			await call(`/api/workspaces/${id(workspaceId)}/e2ee-keys/recovery`, { method: 'POST', body, requestName: 'e2ee-recovery-copy-add' });
		},
	};
}
