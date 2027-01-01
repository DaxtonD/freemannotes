// Every encrypted thing the app stores or sends starts with two bytes: a format version and an
// algorithm id. That's what lets a later version change an algorithm (when every browser ships
// ML-KEM natively, or when ML-DSA replaces Ed25519) and still read everything written before.
// Data on devices that went offline for a month can't be migrated, so this has to exist from the
// first byte ever written. Never reuse a number, even for something that was never released.

import { CryptoFormatError } from './errors';
import { type Bytes, utf8 } from './bytes';

export const FORMAT_VERSION = 1;

export const ALG = {
	/** A Yjs update, checkpoint or awareness message: AES-256-GCM under a per-writer HKDF key. */
	UPDATE_AES256GCM: 0x01,
	/** An attachment: AES-256-GCM in fixed-size chunks, STREAM-style (blobCipher.ts). */
	BLOB_AES256GCM_CHUNKED: 0x02,
	/** A key sealed to one device: X25519 + ML-KEM-768 -> HKDF-SHA-256 -> AES-256-GCM, signed. */
	SEAL_X25519_MLKEM768: 0x03,
	/** A secret wrapped under another symmetric key: HKDF-SHA-256 -> AES-256-GCM. */
	WRAP_AES256GCM: 0x04,
	/** An identity signature: Ed25519 over a purpose-labelled message. */
	SIG_ED25519: 0x05,
	/** A passphrase turned into a key: Argon2id. */
	KDF_ARGON2ID: 0x06,
	/** A device's public keys: X25519 + ML-KEM-768. */
	DEVICE_KEYS_X25519_MLKEM768: 0x07,
} as const;

export type AlgorithmId = (typeof ALG)[keyof typeof ALG];

/**
 * Domain separation: every key derivation, signature and commitment names what it's for, so a
 * value made for one purpose can never be accepted as another.
 */
export function label(purpose: string): Bytes {
	return utf8(`freeman/e2ee/v1/${purpose}`);
}

export function header(alg: AlgorithmId): Bytes {
	return Uint8Array.of(FORMAT_VERSION, alg) as Bytes;
}

/** Throws unless `data` starts with our version and the expected algorithm. */
export function expectHeader(data: Uint8Array, alg: AlgorithmId, what: string): void {
	if (data.length < 2) throw new CryptoFormatError(`${what}: too short to have a header`);
	if (data[0] !== FORMAT_VERSION) {
		throw new CryptoFormatError(`${what}: format version ${data[0]}, this app reads ${FORMAT_VERSION}`);
	}
	if (data[1] !== alg) throw new CryptoFormatError(`${what}: algorithm ${data[1]}, expected ${alg}`);
}
