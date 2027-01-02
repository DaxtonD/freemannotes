// The device's side of the people routes (server/e2eePeopleRouter.js; encrypted-workspaces-plan.md
// decision 66): checking a person in to an encrypted workspace, the trust it leaves, and letting them
// in. Same errors, timeout and no-store as the check between your own devices (pairingApi.ts), so the
// flows treat both alike. Every body that holds bytes is base64url, as the server sends it.

import type { SetupPayload } from './keyStore';
import type { PairingAbortReason, PairingMessage, PairingMessageType, PairingRead, PairingSession, PairingStatus } from './pairingApi';
import { e2eeCall as call, e2eePathPart as id } from './pairingApi';

/** Someone waiting for you to check them in: the bell's "check in" item. */
export type AwaitingPerson = {
	workspaceId: string;
	workspaceName: string;
	userId: string;
	name: string | null;
	email: string;
	joinedAt: string | null;
	hasIdentity: boolean;
	/** You checked them before, with the key they have now: letting them in needs no pictures. */
	checkedBefore: boolean;
	/** A check their waiting panel has open right now. */
	openCheckId: string | null;
};

/** Another member's keys, as the server describes them. Trusted by nothing until checked. */
export type PersonKeys = {
	userId: string;
	name?: string | null;
	identityPublicKey: string | null;
	/** Only to someone who may let them in, while they wait. */
	devices?: Array<{ deviceKeyId: string; devicePublicKeys: string; deviceSignature: string }>;
};

export type TrustRow = { subjectUserId: string; subjectIdentityKey: string; signature: string; createdAt: string };

export type CheckFacts = {
	userId: string;
	name: string | null;
	email: string;
	accountMadeAt: string | null;
	createdVia: 'first-account' | 'invitation' | 'sign-up' | 'admin' | null;
	shared: 'never' | 'since' | 'undated';
	sharedSince: string | null;
	hasIdentity: boolean;
	checkedBefore: boolean;
};

/** The waiting person's panel opens a check. No first message: that waits for whoever answers. */
export function openCheck(args: { workspaceId: string; appDeviceId: string; label: string }): Promise<{ sessionId: string; token: string; expiresAt: string }> {
	return call('/api/e2ee/people/checks', { method: 'POST', body: args, requestName: 'e2ee-person-check-open' });
}

/** Someone who may let them in answers. The first to do so gets it; anyone else is told it's taken. */
export function answerCheck(sessionId: string, deviceKeyId: string): Promise<{ session: PairingSession; token: string; messages: PairingMessage[] }> {
	return call(`/api/e2ee/people/checks/${id(sessionId)}/accept`, { method: 'POST', body: { deviceKeyId }, requestName: 'e2ee-person-check-accept' });
}

/** The other side's messages after `after`; once answered, also what both sides bind into the check. */
export function readPairingMessages(sessionId: string, token: string, after: number): Promise<PairingRead> {
	return call(`/api/e2ee/people/checks/${id(sessionId)}/messages?after=${Math.max(0, Math.floor(after))}`, {
		headers: { 'X-Pairing-Token': token },
		requestName: 'e2ee-person-check-read',
	});
}

export function postPairingMessage(sessionId: string, token: string, type: PairingMessageType, body: string): Promise<{ seq: number; status: PairingStatus }> {
	return call(`/api/e2ee/people/checks/${id(sessionId)}/messages`, { method: 'POST', body: { token, type, body }, requestName: 'e2ee-person-check-post' });
}

/** Ends the check from either side. A person's check always needs a side's token. */
export async function abortPairing(sessionId: string, token?: string, reason: PairingAbortReason = 'cancelled'): Promise<void> {
	if (!token) return;
	await call(`/api/e2ee/people/checks/${id(sessionId)}/abort`, { method: 'POST', body: { token, reason }, requestName: 'e2ee-person-check-abort' });
}

export async function listAwaiting(): Promise<AwaitingPerson[]> {
	const body = await call<{ people?: AwaitingPerson[] }>('/api/e2ee/people/awaiting', { requestName: 'e2ee-people-awaiting' });
	return Array.isArray(body?.people) ? body.people : [];
}

export function readPersonKeys(userId: string, workspaceId: string): Promise<PersonKeys> {
	return call(`/api/e2ee/people/${id(userId)}?workspace=${id(workspaceId)}`, { requestName: 'e2ee-person-keys' });
}

export function readCheckFacts(userId: string, workspaceId: string): Promise<CheckFacts> {
	return call(`/api/e2ee/people/${id(userId)}/facts?workspace=${id(workspaceId)}`, { requestName: 'e2ee-person-facts' });
}

export async function nudgePerson(userId: string, workspaceId: string): Promise<void> {
	await call(`/api/e2ee/people/${id(userId)}/nudge`, { method: 'POST', body: { workspaceId }, requestName: 'e2ee-person-nudge' });
}

export async function readOwnTrust(): Promise<TrustRow[]> {
	const body = await call<{ trust?: TrustRow[] }>('/api/e2ee/people/trust', { requestName: 'e2ee-people-trust-read' });
	return Array.isArray(body?.trust) ? body.trust : [];
}

export async function recordTrust(body: { subjectUserId: string; workspaceId: string; subjectIdentityKey: string; signature: string }): Promise<void> {
	await call('/api/e2ee/people/trust', { method: 'POST', body, requestName: 'e2ee-people-trust-write' });
}

export async function admitPerson(
	workspaceId: string,
	body: { subjectUserId: string; identityKey: string; signature: string; wraps: Array<{ deviceKeyId: string; epoch: number; wrapped: string }> },
): Promise<void> {
	await call(`/api/workspaces/${id(workspaceId)}/e2ee-admissions`, { method: 'POST', body, requestName: 'e2ee-people-admit' });
}

/** Let in to someone else's workspace: this person's first recovery copy of its key. */
export async function addRecoveryCopy(workspaceId: string, body: { epoch: number; wrapped: string; recoveryGeneration: number }): Promise<void> {
	await call(`/api/workspaces/${id(workspaceId)}/e2ee-keys/recovery`, { method: 'POST', body, requestName: 'e2ee-recovery-copy-add' });
}

/**
 * Sets up encryption to join someone else's workspace (POST /api/e2ee/setup): this person's identity and
 * this device, with the first-setup password's pass inside. workspaceKeys.ts prepareJoinSetup makes it.
 */
export function setUpToJoin(setup: SetupPayload & { grant: string }): Promise<{ deviceKeyId: string }> {
	return call('/api/e2ee/setup', { method: 'POST', body: { setup }, requestName: 'e2ee-setup-join' });
}

/** What the person-check flows and letPersonIn need from the server; tests supply the server's own routes. */
export type PeopleApi = {
	openCheck: typeof openCheck;
	answerCheck: typeof answerCheck;
	readPairingMessages: typeof readPairingMessages;
	postPairingMessage: typeof postPairingMessage;
	abortPairing: typeof abortPairing;
	readPersonKeys: typeof readPersonKeys;
	readOwnTrust: typeof readOwnTrust;
	recordTrust: typeof recordTrust;
	admitPerson: typeof admitPerson;
};

export const defaultPeopleApi: PeopleApi = { openCheck, answerCheck, readPairingMessages, postPairingMessage, abortPairing, readPersonKeys, readOwnTrust, recordTrust, admitPerson };
