// The people this person has checked, and the identity key each had (encrypted-workspaces-plan.md,
// decision 66). A workspace key sealed by someone else opens on this device only if its sender is in
// here with that key: that's what stops a key the server made, or someone nobody checked, from
// getting in (decision 24).
//
// The rows come from the server, but the server can't add one: each is signed by this person's own
// identity, and one whose signature doesn't check out is ignored. Nothing here is kept on the device.
// It's only needed when a key from someone else is first opened, which happens online (the key comes
// from the server too); after that the device holds its own copy, sealed by itself.

import { type Bytes, equalBytes } from '../crypto/bytes';
import { verifyTrust } from '../crypto/personSignatures';
import { fromBase64Url } from './base64url';
import type { PeopleApi } from './personCheckApi';

/** userId -> every identity key of theirs this person checked (someone who started over and was checked again has two). */
export type TrustedPeople = ReadonlyMap<string, readonly Bytes[]>;

export async function loadTrustedPeople(args: { api: Pick<PeopleApi, 'readOwnTrust'>; userId: string; ownIdentityPublicKey: Uint8Array }): Promise<TrustedPeople> {
	const trusted = new Map<string, Bytes[]>();
	for (const row of await args.api.readOwnTrust()) {
		let key: Bytes;
		let signature: Bytes;
		try {
			key = fromBase64Url(row.subjectIdentityKey);
			signature = fromBase64Url(row.signature);
		} catch {
			continue;
		}
		if (!(await verifyTrust(args.ownIdentityPublicKey, args.userId, row.subjectUserId, key, signature))) {
			console.warn('[e2ee] ignored a trust row this person did not sign');
			continue;
		}
		const keys = trusted.get(row.subjectUserId) ?? [];
		if (!keys.some((known) => equalBytes(known, key))) keys.push(key);
		trusted.set(row.subjectUserId, keys);
	}
	return trusted;
}

export function isTrusted(trusted: TrustedPeople, userId: string, identityKey: Uint8Array): boolean {
	return (trusted.get(userId) ?? []).some((key) => equalBytes(key, identityKey));
}
