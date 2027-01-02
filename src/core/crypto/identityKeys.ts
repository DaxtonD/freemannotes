// A person's identity key (plan decision 12): one Ed25519 key per person, Matrix-style. It signs
// that person's device keys after their own device check, and every key they seal for someone
// else. Other people check the PERSON once and from then on trust whatever that identity signed,
// which is how "check a person once, ever" works without re-checking every new phone.
//
// The private half has to travel (to your own new devices through a checked ceremony, and into
// recovery), so it is extractable. Where a device keeps it is phase 4's decision.
//
// Signatures carry an algorithm id so ML-DSA can replace Ed25519 later. There is no hurry: a
// signature can't be recorded now and forged later the way a recorded key exchange can be broken
// later, so post-quantum signing only matters once someone can break Ed25519 in real time.

import { ALG, expectHeader, header, label } from './algorithms';
import { type Bytes, concatBytes, encodeFields, utf8 } from './bytes';
import { CryptoFormatError } from './errors';
import {
	ED25519_SIGNATURE_LENGTH,
	ed25519Sign,
	ed25519Verify,
	exportEd25519Public,
	exportPkcs8,
	generateEd25519,
	importEd25519Private,
	importEd25519Public,
} from './primitives';

export const SIGNATURE_LENGTH = 2 + ED25519_SIGNATURE_LENGTH;

export interface IdentityKeyPair {
	privateKey: CryptoKey;
	/** Raw 32-byte Ed25519 public key: what other people remember after checking you. */
	publicKey: Bytes;
}

/**
 * What a signature vouches for. Part of the signed bytes, so a signature made for one purpose can
 * never be replayed as another (a device-key signature passed off as a sealed-key signature).
 */
export type SignaturePurpose =
	| 'device-keys'
	| 'sealed-key'
	| 'self-test'
	| 'recovery-change'
	| 'passkey-wrap'
	| 'device-removal'
	| 'archive-restore'
	| 'archive-move'
	// Checking people in to an encrypted workspace (personSignatures.ts, plan decision 66).
	| 'person-trust'
	| 'admission';

export async function generateIdentityKey(): Promise<IdentityKeyPair> {
	const pair = await generateEd25519(true);
	return { privateKey: pair.privateKey, publicKey: await exportEd25519Public(pair.publicKey) };
}

/** PKCS#8 bytes of the private key, for sealing to your own new device or wrapping for recovery. */
export async function exportIdentityPrivateKey(identity: IdentityKeyPair): Promise<Bytes> {
	return exportPkcs8(identity.privateKey);
}

/**
 * Brings an identity back from PKCS#8 plus its public key, and proves the two belong together by
 * signing and verifying a probe. A mismatched pair (corrupted recovery data, a mix-up between two
 * people's rows) would otherwise sign things nobody can verify, which surfaces much later as a
 * baffling "this person isn't trusted".
 */
export async function importIdentityKey(pkcs8: Uint8Array, publicKey: Uint8Array, extractable: boolean): Promise<IdentityKeyPair> {
	const privateKey = await importEd25519Private(pkcs8, extractable);
	const identity: IdentityKeyPair = { privateKey, publicKey: concatBytes(publicKey) };
	// Its own purpose, which nothing else accepts, so the probe signature is worthless to anyone.
	const probe = utf8('freeman identity probe');
	const signature = await signAs(identity, 'self-test', probe);
	if (!(await verifySignature(identity.publicKey, 'self-test', probe, signature))) {
		throw new CryptoFormatError('identity key: the private and public halves do not match');
	}
	return identity;
}

function signedMessage(purpose: SignaturePurpose, message: Uint8Array): Bytes {
	return encodeFields([
		['label', label(`signature/${purpose}`)],
		['message', message],
	]);
}

/** A 66-byte signature: version, algorithm id, then the Ed25519 signature. */
export async function signAs(identity: IdentityKeyPair, purpose: SignaturePurpose, message: Uint8Array): Promise<Bytes> {
	const signature = await ed25519Sign(identity.privateKey, signedMessage(purpose, message));
	return concatBytes(header(ALG.SIG_ED25519), signature);
}

/**
 * True only for a well-formed signature by `publicKey` over exactly this purpose and message.
 * Anything malformed is simply false: the caller's only decision is accept or reject.
 */
export async function verifySignature(
	publicKey: Uint8Array,
	purpose: SignaturePurpose,
	message: Uint8Array,
	signature: Uint8Array,
): Promise<boolean> {
	if (signature.length !== SIGNATURE_LENGTH) return false;
	try {
		expectHeader(signature, ALG.SIG_ED25519, 'signature');
		const key = await importEd25519Public(publicKey);
		return await ed25519Verify(key, signature.subarray(2), signedMessage(purpose, message));
	} catch {
		return false;
	}
}

function deviceKeysMessage(userId: string, encodedDeviceKeys: Uint8Array): Bytes {
	// The user id is signed too, so the server can't move one person's device under another person.
	return encodeFields([
		['user', utf8(userId)],
		['device-keys', encodedDeviceKeys],
	]);
}

/** Vouches that these device keys belong to this person (deviceKeys.ts encodes them). */
export async function signDeviceKeys(identity: IdentityKeyPair, userId: string, encodedDeviceKeys: Uint8Array): Promise<Bytes> {
	return signAs(identity, 'device-keys', deviceKeysMessage(userId, encodedDeviceKeys));
}

export async function verifyDeviceKeys(
	identityPublicKey: Uint8Array,
	userId: string,
	encodedDeviceKeys: Uint8Array,
	signature: Uint8Array,
): Promise<boolean> {
	return verifySignature(identityPublicKey, 'device-keys', deviceKeysMessage(userId, encodedDeviceKeys), signature);
}
