// Letting a checked person into an encrypted workspace, from the device of whoever checked them
// (encrypted-workspaces-plan.md, decision 66): the workspace's key sealed to each of their devices,
// the trust row, and the signed admission, sent as one.
//
// `checkedIdentityKey` is the one thing taken on trust, and it must come from the check itself (the
// other device's hand-over, inside the channel the pictures confirmed) or from this person's own
// signed trust rows (someone checked before). Everything the server says is held against it:
//   - the identity key it shows now must be that one, or it's showing someone else;
//   - each device it lists must be signed by that identity (sealKeyForDevice refuses otherwise), so
//     it can't slip in a device of its own and be sealed the key.
// One device that doesn't check out stops the whole thing: something is wrong, and letting the person
// in on the rest would hide it.

import { type Bytes, equalBytes } from '../crypto/bytes';
import { sealKeyForDevice } from '../crypto/contentKeys';
import { UntrustedKeyError } from '../crypto/errors';
import type { IdentityKeyPair } from '../crypto/identityKeys';
import { signAdmission, signTrust } from '../crypto/personSignatures';
import { fromBase64Url, toBase64Url } from './base64url';
import type { KeyStore } from './keyStore';
import type { PeopleApi } from './personCheckApi';
import { loadTrustedPeople } from './trustedPeople';
import { openWorkspaceKey } from './workspaceKeys';

/** The person wasn't checked by this person with the key they have now: the pictures are needed. */
export class NotCheckedError extends Error {
	constructor() {
		super('this person needs checking first');
		this.name = 'NotCheckedError';
	}
}

const EPOCH = 0;

export async function letPersonIn(args: {
	store: KeyStore;
	api: Pick<PeopleApi, 'readPersonKeys' | 'recordTrust' | 'admitPerson'>;
	userId: string;
	workspaceId: string;
	subjectUserId: string;
	checkedIdentityKey: Uint8Array;
}): Promise<void> {
	const workspaceId = args.workspaceId.toLowerCase();
	const person = await args.store.getPerson(args.userId);
	if (!person) throw new UntrustedKeyError('let in: this device has no keys');
	const identity: IdentityKeyPair = { privateKey: person.identityPrivateKey, publicKey: person.identityPublicKey };
	const workspaceKey = await openWorkspaceKey(args.store, args.userId, workspaceId, EPOCH);
	if (!workspaceKey) throw new UntrustedKeyError('let in: this device has no key for that workspace');

	const shown = await args.api.readPersonKeys(args.subjectUserId, workspaceId);
	const shownKey = shown.identityPublicKey ? fromBase64Url(shown.identityPublicKey) : null;
	if (!shownKey || !equalBytes(shownKey, args.checkedIdentityKey)) {
		throw new UntrustedKeyError('let in: the server shows a different identity for them than the check did');
	}
	const devices = shown.devices ?? [];
	if (devices.length === 0) throw new UntrustedKeyError('let in: they have no device to send the key to');

	const wraps: Array<{ deviceKeyId: string; epoch: number; wrapped: string }> = [];
	for (const device of devices) {
		const sealed = await sealKeyForDevice({
			secret: workspaceKey,
			descriptor: { purpose: 'workspace-key', scopeId: workspaceId, epoch: EPOCH },
			recipient: {
				userId: args.subjectUserId,
				identityPublicKey: args.checkedIdentityKey,
				encodedDeviceKeys: fromBase64Url(device.devicePublicKeys),
				deviceSignature: fromBase64Url(device.deviceSignature),
			},
			sender: identity,
		});
		wraps.push({ deviceKeyId: device.deviceKeyId, epoch: EPOCH, wrapped: toBase64Url(sealed) });
	}

	// The server wants this person's own record of the check before it takes the admission. Safe to repeat.
	const trustSignature = await signTrust(identity, args.userId, args.subjectUserId, args.checkedIdentityKey);
	await args.api.recordTrust({ subjectUserId: args.subjectUserId, workspaceId, subjectIdentityKey: toBase64Url(args.checkedIdentityKey), signature: toBase64Url(trustSignature) });
	const signature = await signAdmission(identity, workspaceId, args.subjectUserId, args.checkedIdentityKey);
	await args.api.admitPerson(workspaceId, { subjectUserId: args.subjectUserId, identityKey: toBase64Url(args.checkedIdentityKey), signature: toBase64Url(signature), wraps });
}

/**
 * Someone this person checked before joined another of their workspaces (decision 66 B7): no
 * pictures, as long as the key they have now is one this person checked. Otherwise NotCheckedError,
 * and the screen offers the check instead.
 */
export async function letCheckedPersonIn(args: {
	store: KeyStore;
	api: Pick<PeopleApi, 'readPersonKeys' | 'recordTrust' | 'admitPerson' | 'readOwnTrust'>;
	userId: string;
	workspaceId: string;
	subjectUserId: string;
}): Promise<void> {
	const person = await args.store.getPerson(args.userId);
	if (!person) throw new UntrustedKeyError('let in: this device has no keys');
	const shown = await args.api.readPersonKeys(args.subjectUserId, args.workspaceId.toLowerCase());
	const shownKey: Bytes | null = shown.identityPublicKey ? fromBase64Url(shown.identityPublicKey) : null;
	const trusted = await loadTrustedPeople({ api: args.api, userId: args.userId, ownIdentityPublicKey: person.identityPublicKey });
	const known = shownKey ? (trusted.get(args.subjectUserId) ?? []).find((key) => equalBytes(key, shownKey)) : undefined;
	if (!known) throw new NotCheckedError();
	await letPersonIn({ ...args, checkedIdentityKey: known });
}
