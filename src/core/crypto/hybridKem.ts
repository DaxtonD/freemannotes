// The hybrid key encapsulation (plan decision 13): one shared key from X25519 AND ML-KEM-768, so an
// attacker has to break both. X25519 is what's safe today; ML-KEM-768 is for "record it now,
// decrypt it when quantum computers arrive", which matters here because sealed keys sit on the
// server for years and anyone holding a database copy holds them too.
//
// ML-KEM comes from @noble/post-quantum, because only Chrome 155 ships it in WebCrypto (Firefox
// Nightly only, Safari not at all, as of December 2026). That library has been self-audited, not
// independently audited. That's acceptable ONLY because of the hybrid: a flaw in it still leaves
// X25519 protecting the key. The 10,000-vector known-answer test checks its output.
//
// The combiner is the conservative kind: both secrets AND everything either side sent go through
// HKDF. X-Wing (an IETF draft) proves a leaner version safe; ours includes more, which can only
// make it stronger, and lets the X25519 half stay a non-extractable WebCrypto key.

import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';
import { label } from './algorithms';
import { type Bytes, concatBytes, encodeFields, wipe } from './bytes';
import { type DeviceKeys, type DevicePublicKeys } from './deviceKeys';
import { CryptoFormatError } from './errors';
import { X25519_PUBLIC_LENGTH, exportX25519Public, generateX25519, hkdf, importX25519Public, sha256, x25519 } from './primitives';

export const MLKEM768_CIPHERTEXT_LENGTH = 1088;
export const ENCAPSULATION_LENGTH = X25519_PUBLIC_LENGTH + MLKEM768_CIPHERTEXT_LENGTH;

async function combine(
	mlkemSecret: Uint8Array,
	x25519Secret: Uint8Array,
	ephemeralPublic: Uint8Array,
	mlkemCiphertext: Uint8Array,
	recipient: DevicePublicKeys,
	context: Uint8Array,
): Promise<Bytes> {
	// Hashed, because HKDF's info is capped at 1024 bytes in OpenSSL (Node) and the ML-KEM
	// ciphertext alone is 1088.
	const transcript = await sha256(
		encodeFields([
			['ephemeral-x25519', ephemeralPublic],
			['mlkem-ciphertext', mlkemCiphertext],
			['recipient-x25519', recipient.x25519],
			['recipient-mlkem', recipient.mlkem],
			// What the key is for, so one encapsulation can't be passed off as another.
			['context', context],
		]),
	);
	return hkdf(
		concatBytes(mlkemSecret, x25519Secret),
		new Uint8Array(0),
		encodeFields([
			['label', label('hybrid-kem')],
			['transcript', transcript],
		]),
		32,
	);
}

/**
 * A fresh 32-byte key only `recipient` can recover, plus the 1120 bytes that let it: an ephemeral
 * X25519 public key and an ML-KEM ciphertext. Nothing here says who made it; sealed keys get that
 * from the sender's signature (contentKeys.ts).
 */
export async function hybridEncapsulate(
	recipient: DevicePublicKeys,
	context: Uint8Array,
): Promise<{ encapsulation: Bytes; sharedKey: Bytes }> {
	const ephemeral = await generateX25519(false);
	const ephemeralPublic = await exportX25519Public(ephemeral.publicKey);
	const x25519Secret = await x25519(ephemeral.privateKey, await importX25519Public(recipient.x25519));
	// Throws on a malformed ML-KEM public key (FIPS 203's modulus check), which is what we want.
	const { cipherText, sharedSecret } = ml_kem768.encapsulate(recipient.mlkem);
	try {
		const sharedKey = await combine(sharedSecret, x25519Secret, ephemeralPublic, cipherText, recipient, context);
		return { encapsulation: concatBytes(ephemeralPublic, cipherText), sharedKey };
	} finally {
		wipe(x25519Secret);
		wipe(sharedSecret);
	}
}

/**
 * The same key, on the recipient device. A changed ML-KEM ciphertext doesn't throw: ML-KEM's
 * "implicit rejection" returns an unrelated secret instead, so tampering shows up as the AES-GCM
 * check failing on whatever this key was meant to open.
 */
export async function hybridDecapsulate(device: DeviceKeys, encapsulation: Uint8Array, context: Uint8Array): Promise<Bytes> {
	if (encapsulation.length !== ENCAPSULATION_LENGTH) throw new CryptoFormatError('hybrid encapsulation: wrong length');
	const ephemeralPublic = encapsulation.subarray(0, X25519_PUBLIC_LENGTH);
	const mlkemCiphertext = encapsulation.subarray(X25519_PUBLIC_LENGTH);
	const x25519Secret = await x25519(device.x25519Private, await importX25519Public(ephemeralPublic));
	const mlkemSecret = ml_kem768.decapsulate(mlkemCiphertext, device.mlkemSecret);
	try {
		return await combine(mlkemSecret, x25519Secret, ephemeralPublic, mlkemCiphertext, device.public, context);
	} finally {
		wipe(x25519Secret);
		wipe(mlkemSecret);
	}
}
