// What a device signs, with the person's identity key, to change how they get back in (plan
// decision 52): a new recovery phrase, and a passkey's sealed copy of the recovery master key.
//
// The server checks these signatures before it stores anything. Without them, a stolen session
// alone (no device, no keys) could post a "new phrase" of junk and destroy the real phrase, the
// stored identity and every recovery copy at once, or overwrite a passkey's copy. Only a device
// that holds the identity key can sign, and every one of the person's devices does (decision 39).
//
// server/e2eeRecovery.js builds the same bytes and verifies them; tests/e2ee-recovery.test.js signs
// here and verifies there, so the two can't drift apart quietly. Lists are signed in one order
// (sorted), so the order a device happens to send them in doesn't matter.

import { type Bytes, encodeFields, utf8 } from './bytes';
import { type IdentityKeyPair, signAs, verifySignature } from './identityKeys';

export type RecoveryChange = {
	userId: string;
	/** The generation being replaced: the server's current one. */
	generation: number;
	/** The device sending it, which gets no delivery of its own. */
	fromDeviceKeyId: string;
	recoveryKit: Uint8Array;
	identityWrapped: Uint8Array;
	/** Every recovery copy, under the new key. Workspace ids in their one spelling: lowercase, hyphenated. */
	workspaces: ReadonlyArray<{ workspaceId: string; epoch: number; wrapped: Uint8Array }>;
	/** The new key sealed to each of the person's other devices. */
	deliveries: ReadonlyArray<{ deviceKeyId: string; sealed: Uint8Array }>;
	passkeyWrap: { credentialId: string; wrapped: Uint8Array } | null;
};

function sortedFields(entries: ReadonlyArray<readonly [string, Uint8Array]>): Bytes {
	return encodeFields([...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

export function recoveryChangeMessage(change: RecoveryChange): Bytes {
	return encodeFields([
		['user', utf8(change.userId)],
		['generation', utf8(String(change.generation))],
		['from-device', utf8(change.fromDeviceKeyId)],
		['recovery-kit', change.recoveryKit],
		['identity-wrapped', change.identityWrapped],
		['workspaces', sortedFields(change.workspaces.map((w) => [`${w.workspaceId}|${w.epoch}`, w.wrapped] as const))],
		['deliveries', sortedFields(change.deliveries.map((d) => [d.deviceKeyId, d.sealed] as const))],
		['passkey', change.passkeyWrap ? encodeFields([['credential', utf8(change.passkeyWrap.credentialId)], ['wrapped', change.passkeyWrap.wrapped]]) : new Uint8Array(0)],
	]);
}

export async function signRecoveryChange(identity: IdentityKeyPair, change: RecoveryChange): Promise<Bytes> {
	return signAs(identity, 'recovery-change', recoveryChangeMessage(change));
}

export async function verifyRecoveryChange(identityPublicKey: Uint8Array, change: RecoveryChange, signature: Uint8Array): Promise<boolean> {
	return verifySignature(identityPublicKey, 'recovery-change', recoveryChangeMessage(change), signature);
}

export type PasskeyWrap = { userId: string; credentialId: string; generation: number; wrapped: Uint8Array };

export function passkeyWrapMessage(wrap: PasskeyWrap): Bytes {
	return encodeFields([
		['user', utf8(wrap.userId)],
		['credential', utf8(wrap.credentialId)],
		['generation', utf8(String(wrap.generation))],
		['wrapped', wrap.wrapped],
	]);
}

export async function signPasskeyWrap(identity: IdentityKeyPair, wrap: PasskeyWrap): Promise<Bytes> {
	return signAs(identity, 'passkey-wrap', passkeyWrapMessage(wrap));
}
