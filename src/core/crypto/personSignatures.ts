// What a device signs after checking another person (encrypted-workspaces-plan.md, decision 66).
//
// The server builds exactly these bytes to verify them (server/e2eeAdmission.js trustMessage and
// admissionMessage), and tests/e2ee-person-signatures.test.js holds the two side by side, so neither
// can drift without the other noticing.
//
//   person-trust  "I checked this person, and this is their identity key." Signed by the one who
//                 checked. Trust is between people, so no workspace is in it.
//   admission     "I let this person, with this key, into this workspace." Signed by whoever let
//                 them in; the members list shows it as "checked in by".

import { type Bytes, encodeFields, utf8 } from './bytes';
import { type IdentityKeyPair, signAs, verifySignature } from './identityKeys';

export function trustMessage(userId: string, subjectUserId: string, subjectIdentityKey: Uint8Array): Bytes {
	return encodeFields([
		['user', utf8(userId)],
		['subject', utf8(subjectUserId)],
		['subject-identity', subjectIdentityKey],
	]);
}

export function admissionMessage(workspaceId: string, userId: string, identityKey: Uint8Array): Bytes {
	return encodeFields([
		['workspace', utf8(workspaceId)],
		['user', utf8(userId)],
		['identity', identityKey],
	]);
}

export function signTrust(identity: IdentityKeyPair, userId: string, subjectUserId: string, subjectIdentityKey: Uint8Array): Promise<Bytes> {
	return signAs(identity, 'person-trust', trustMessage(userId, subjectUserId, subjectIdentityKey));
}

/** True only for this person's own signature over exactly this trust. */
export function verifyTrust(ownIdentityPublicKey: Uint8Array, userId: string, subjectUserId: string, subjectIdentityKey: Uint8Array, signature: Uint8Array): Promise<boolean> {
	return verifySignature(ownIdentityPublicKey, 'person-trust', trustMessage(userId, subjectUserId, subjectIdentityKey), signature);
}

export function signAdmission(identity: IdentityKeyPair, workspaceId: string, userId: string, identityKey: Uint8Array): Promise<Bytes> {
	return signAs(identity, 'admission', admissionMessage(workspaceId, userId, identityKey));
}
