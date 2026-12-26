// Workspace keys (WK) and note keys (NK), and the two ways a key travels (plan section 2):
//
// - wrapped: under another symmetric key the reader already has. An NK under its workspace's WK;
//   a WK or an identity key under the person's recovery master key.
// - sealed: to one device's public keys, signed by the sender's identity. A WK for a member's
//   device, an NK for someone a single note is shared with.
//
// Both bind a descriptor (what the key is, for which workspace or note, which epoch) into the
// authenticated data. Without it the server could hand you a genuine key in the wrong place: last
// epoch's key as this one's, or one note's key as another's.
//
// The signature on a sealed key is not decoration. Anyone can encrypt to a device's public key,
// the server included, so without it the server could seal a workspace key IT made, and your
// device would happily encrypt new notes under a key the server knows. The receiving device only
// accepts a sealed key signed by an identity it already trusts (its own, or a checked person's).

import { ALG, expectHeader, header, label } from './algorithms';
import { type Bytes, concatBytes, encodeFields, randomBytes, u32be, utf8 } from './bytes';
import { type DeviceKeys, decodeDevicePublicKeys, deviceKeyIdOf } from './deviceKeys';
import { CryptoFormatError, DecryptionError, UntrustedKeyError } from './errors';
import { ENCAPSULATION_LENGTH, hybridDecapsulate, hybridEncapsulate } from './hybridKem';
import { type IdentityKeyPair, SIGNATURE_LENGTH, signAs, verifyDeviceKeys, verifySignature } from './identityKeys';
import { AES_KEY_LENGTH, GCM_IV_LENGTH, GCM_TAG_LENGTH, aesGcmDecrypt, aesGcmEncrypt, hkdf, importAesGcmKey } from './primitives';

export const CONTENT_KEY_LENGTH = AES_KEY_LENGTH;
/** Identity keys travel as PKCS#8 (48 bytes); keep some headroom, refuse anything silly. */
const MAX_SECRET_LENGTH = 256;

export type KeyPurpose = 'workspace-key' | 'note-key' | 'identity-key' | 'recovery-master-key';

export interface KeyDescriptor {
	purpose: KeyPurpose;
	/**
	 * Which thing the key belongs to: the workspace id for a WK, the canonical room id
	 * (`<workspaceId>:<noteId>`, never a shared-placement alias) for an NK, the user id for an
	 * identity key or recovery master key.
	 */
	scopeId: string;
	/** Bumped by key rotation (phase 8); 0 for keys that never rotate. */
	epoch: number;
}

/** A fresh 256-bit WK or NK. Kept as bytes in memory, because it gets wrapped for others. */
export function generateContentKey(): Bytes {
	return randomBytes(CONTENT_KEY_LENGTH);
}

export function encodeKeyDescriptor(descriptor: KeyDescriptor): Bytes {
	if (!descriptor.scopeId) throw new CryptoFormatError('key descriptor: no scope');
	return encodeFields([
		['purpose', utf8(descriptor.purpose)],
		['scope', utf8(descriptor.scopeId)],
		['epoch', u32be(descriptor.epoch)],
	]);
}

function checkSecretLength(secret: Uint8Array, what: string): void {
	if (secret.length === 0 || secret.length > MAX_SECRET_LENGTH) throw new CryptoFormatError(`${what}: secret length out of range`);
}

// ---- wrapped under a symmetric key --------------------------------------------------------------

/**
 * A key of its own for wrapping, derived from the wrapping key, so a WK used to wrap note keys is
 * never itself an AES key for anything else.
 */
async function keyEncryptionKey(wrappingKey: Uint8Array): Promise<CryptoKey> {
	if (wrappingKey.length !== AES_KEY_LENGTH) throw new CryptoFormatError('wrapping key must be 32 bytes');
	return importAesGcmKey(await hkdf(wrappingKey, new Uint8Array(0), label('wrap'), AES_KEY_LENGTH));
}

/** Layout: version, algorithm, 12-byte random IV, AES-GCM ciphertext and tag. */
export async function wrapSecret(wrappingKey: Uint8Array, secret: Uint8Array, descriptor: KeyDescriptor): Promise<Bytes> {
	checkSecretLength(secret, 'wrap');
	const head = header(ALG.WRAP_AES256GCM);
	const iv = randomBytes(GCM_IV_LENGTH);
	const aad = concatBytes(head, encodeKeyDescriptor(descriptor));
	const ciphertext = await aesGcmEncrypt(await keyEncryptionKey(wrappingKey), iv, secret, aad);
	return concatBytes(head, iv, ciphertext);
}

export async function unwrapSecret(wrappingKey: Uint8Array, wrapped: Uint8Array, descriptor: KeyDescriptor): Promise<Bytes> {
	expectHeader(wrapped, ALG.WRAP_AES256GCM, 'wrapped key');
	if (wrapped.length < 2 + GCM_IV_LENGTH + GCM_TAG_LENGTH + 1) throw new CryptoFormatError('wrapped key: too short');
	const head = wrapped.subarray(0, 2);
	const iv = wrapped.subarray(2, 2 + GCM_IV_LENGTH);
	const ciphertext = wrapped.subarray(2 + GCM_IV_LENGTH);
	const aad = concatBytes(head, encodeKeyDescriptor(descriptor));
	return aesGcmDecrypt(await keyEncryptionKey(wrappingKey), iv, ciphertext, aad, 'wrapped key');
}

// ---- sealed to a device -------------------------------------------------------------------------

async function sealContext(descriptor: KeyDescriptor, recipientKeyId: Uint8Array, senderIdentity: Uint8Array): Promise<Bytes> {
	return encodeFields([
		['label', label('sealed-key')],
		['descriptor', encodeKeyDescriptor(descriptor)],
		// Bound to one device, so a row can't be copied to another device's slot...
		['recipient', recipientKeyId],
		// ...and to its sender, so a valid row can't be re-signed by someone else and still open.
		['sender', senderIdentity],
	]);
}

/** A device to seal to, as the server serves it: its keys, whose they are, and that person's signature over them. */
export interface SealRecipient {
	userId: string;
	/** The recipient person's identity, which the CALLER already trusts (its own, or a checked person's). */
	identityPublicKey: Uint8Array;
	/** The device's public keys as encoded by deviceKeys.ts. */
	encodedDeviceKeys: Uint8Array;
	/** `identityPublicKey`'s signature over those keys (signDeviceKeys). */
	deviceSignature: Uint8Array;
}

/**
 * Seals `secret` so only the recipient device can open it, signed by `sender`.
 *
 * Refuses unless the device's keys are signed by the recipient's identity. Otherwise the server,
 * which hands out device keys, could slip in a device of its own and receive a workspace key; the
 * check lives here rather than with every caller so it can't be forgotten.
 *
 * Layout: version, algorithm, 1120-byte hybrid encapsulation, 12-byte IV, AES-GCM ciphertext and
 * tag, then the sender's 66-byte signature over everything before it plus the context.
 */
export async function sealKeyForDevice(args: {
	secret: Uint8Array;
	descriptor: KeyDescriptor;
	recipient: SealRecipient;
	sender: IdentityKeyPair;
}): Promise<Bytes> {
	checkSecretLength(args.secret, 'seal');
	const { userId, identityPublicKey, encodedDeviceKeys, deviceSignature } = args.recipient;
	if (!(await verifyDeviceKeys(identityPublicKey, userId, encodedDeviceKeys, deviceSignature))) {
		throw new UntrustedKeyError('sealed key: that device is not signed by the person it belongs to');
	}
	const recipient = decodeDevicePublicKeys(encodedDeviceKeys);
	const context = await sealContext(args.descriptor, await deviceKeyIdOf(encodedDeviceKeys), args.sender.publicKey);
	const { encapsulation, sharedKey } = await hybridEncapsulate(recipient, context);
	const head = header(ALG.SEAL_X25519_MLKEM768);
	const iv = randomBytes(GCM_IV_LENGTH);
	const ciphertext = await aesGcmEncrypt(await importAesGcmKey(sharedKey), iv, args.secret, concatBytes(head, context));
	sharedKey.fill(0);
	const body = concatBytes(head, encapsulation, iv, ciphertext);
	const signature = await signAs(args.sender, 'sealed-key', concatBytes(body, context));
	return concatBytes(body, signature);
}

/**
 * Opens a sealed key on the recipient device. `senderIdentity` is the identity the caller already
 * trusts to have sent it (its own, or a person it checked); deciding that is the caller's job, and
 * the one thing that makes this safe. Throws DecryptionError if the signature isn't that sender's,
 * the row was meant for another device, or anything was changed.
 */
export async function openSealedKey(args: {
	sealed: Uint8Array;
	descriptor: KeyDescriptor;
	recipient: DeviceKeys;
	senderIdentity: Uint8Array;
}): Promise<Bytes> {
	const { sealed } = args;
	expectHeader(sealed, ALG.SEAL_X25519_MLKEM768, 'sealed key');
	const minimum = 2 + ENCAPSULATION_LENGTH + GCM_IV_LENGTH + GCM_TAG_LENGTH + 1 + SIGNATURE_LENGTH;
	if (sealed.length < minimum) throw new CryptoFormatError('sealed key: too short');

	const body = sealed.subarray(0, sealed.length - SIGNATURE_LENGTH);
	const signature = sealed.subarray(sealed.length - SIGNATURE_LENGTH);
	const context = await sealContext(args.descriptor, args.recipient.keyId, args.senderIdentity);
	// Signature first: nothing from an untrusted sender gets as far as a decapsulation.
	if (!(await verifySignature(args.senderIdentity, 'sealed-key', concatBytes(body, context), signature))) {
		throw new DecryptionError('sealed key: not signed by the expected sender, or meant for something else');
	}

	const head = body.subarray(0, 2);
	const encapsulation = body.subarray(2, 2 + ENCAPSULATION_LENGTH);
	const iv = body.subarray(2 + ENCAPSULATION_LENGTH, 2 + ENCAPSULATION_LENGTH + GCM_IV_LENGTH);
	const ciphertext = body.subarray(2 + ENCAPSULATION_LENGTH + GCM_IV_LENGTH);
	const sharedKey = await hybridDecapsulate(args.recipient, encapsulation, context);
	try {
		return await aesGcmDecrypt(await importAesGcmKey(sharedKey), iv, ciphertext, concatBytes(head, context), 'sealed key');
	} finally {
		sharedKey.fill(0);
	}
}
