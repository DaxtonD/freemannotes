// Thin wrappers over WebCrypto, so the rest of the core reads as "derive", "seal", "sign" rather
// than as SubtleCrypto parameter objects. Everything here is the browser's own implementation;
// the only primitive we take from a library is ML-KEM (see hybridKem.ts for why).

import { type Bytes, asBytes } from './bytes';
import { CryptoFormatError, DecryptionError } from './errors';

export const AES_KEY_LENGTH = 32;
export const GCM_IV_LENGTH = 12;
export const GCM_TAG_LENGTH = 16;
export const X25519_PUBLIC_LENGTH = 32;
export const ED25519_PUBLIC_LENGTH = 32;
export const ED25519_SIGNATURE_LENGTH = 64;

function subtle(): SubtleCrypto {
	const api = globalThis.crypto?.subtle;
	// Missing on a plain-http origin other than localhost. Encryption can't work there at all.
	if (!api) throw new Error('WebCrypto is unavailable: the page needs HTTPS (or localhost).');
	return api;
}

/**
 * Whether this browser has everything the encryption core needs. Real calls rather than feature
 * sniffing, because a browser can expose the API and still refuse an algorithm. X25519 arrived in
 * Chrome 133 / Firefox 130 / Safari 17, Ed25519 in Chrome 137 / Firefox 129 / Safari 17.
 */
export async function checkCryptoSupport(): Promise<{ ok: boolean; missing: string[] }> {
	const missing: string[] = [];
	const attempt = async (name: string, run: () => Promise<unknown>) => {
		try {
			await run();
		} catch {
			missing.push(name);
		}
	};
	if (!globalThis.crypto?.subtle) return { ok: false, missing: ['WebCrypto'] };
	await attempt('X25519', () => generateX25519(false));
	await attempt('Ed25519', () => generateEd25519(false));
	await attempt('AES-GCM', () => subtle().generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt']));
	await attempt('HKDF', () => hkdf(new Uint8Array(32), new Uint8Array(0), new Uint8Array(0), 32));
	return { ok: missing.length === 0, missing };
}

export async function sha256(data: Uint8Array): Promise<Bytes> {
	return new Uint8Array(await subtle().digest('SHA-256', asBytes(data)));
}

// OpenSSL (so Node, and any engine built on it) refuses HKDF info longer than this, with nothing
// more helpful than "the operation failed". Hash anything long before it goes in.
const MAX_HKDF_INFO = 1024;

/** HKDF-SHA-256 (RFC 5869). An empty salt means HashLen zero bytes, as the RFC says. */
export async function hkdf(ikm: Uint8Array, salt: Uint8Array, info: Uint8Array, length: number): Promise<Bytes> {
	if (info.length > MAX_HKDF_INFO) throw new CryptoFormatError(`HKDF info is ${info.length} bytes; hash it below ${MAX_HKDF_INFO} first`);
	const key = await subtle().importKey('raw', asBytes(ikm), 'HKDF', false, ['deriveBits']);
	const bits = await subtle().deriveBits(
		{ name: 'HKDF', hash: 'SHA-256', salt: asBytes(salt), info: asBytes(info) },
		key,
		length * 8,
	);
	return new Uint8Array(bits);
}

/** A non-extractable AES-256-GCM key: usable, never readable back as bytes. */
export async function importAesGcmKey(raw: Uint8Array): Promise<CryptoKey> {
	if (raw.length !== AES_KEY_LENGTH) throw new CryptoFormatError(`AES key must be ${AES_KEY_LENGTH} bytes`);
	return subtle().importKey('raw', asBytes(raw), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

/** Returns ciphertext with the 16-byte tag on the end, which is how WebCrypto lays it out. */
export async function aesGcmEncrypt(key: CryptoKey, iv: Uint8Array, plaintext: Uint8Array, aad: Uint8Array): Promise<Bytes> {
	if (iv.length !== GCM_IV_LENGTH) throw new CryptoFormatError(`GCM IV must be ${GCM_IV_LENGTH} bytes`);
	const out = await subtle().encrypt(
		{ name: 'AES-GCM', iv: asBytes(iv), additionalData: asBytes(aad), tagLength: GCM_TAG_LENGTH * 8 },
		key,
		asBytes(plaintext),
	);
	return new Uint8Array(out);
}

export async function aesGcmDecrypt(key: CryptoKey, iv: Uint8Array, ciphertext: Uint8Array, aad: Uint8Array, what: string): Promise<Bytes> {
	if (iv.length !== GCM_IV_LENGTH) throw new CryptoFormatError(`${what}: GCM IV must be ${GCM_IV_LENGTH} bytes`);
	if (ciphertext.length < GCM_TAG_LENGTH) throw new CryptoFormatError(`${what}: shorter than a GCM tag`);
	try {
		const out = await subtle().decrypt(
			{ name: 'AES-GCM', iv: asBytes(iv), additionalData: asBytes(aad), tagLength: GCM_TAG_LENGTH * 8 },
			key,
			asBytes(ciphertext),
		);
		return new Uint8Array(out);
	} catch {
		throw new DecryptionError(`${what}: wrong key, or the data was changed`);
	}
}

async function hmacKey(raw: Uint8Array, usage: 'sign' | 'verify'): Promise<CryptoKey> {
	return subtle().importKey('raw', asBytes(raw), { name: 'HMAC', hash: 'SHA-256' }, false, [usage]);
}

export async function hmacSha256(key: Uint8Array, data: Uint8Array): Promise<Bytes> {
	return new Uint8Array(await subtle().sign('HMAC', await hmacKey(key, 'sign'), asBytes(data)));
}

/** WebCrypto's verify compares in constant time, which a hand-rolled === would not. */
export async function hmacSha256Verify(key: Uint8Array, data: Uint8Array, mac: Uint8Array): Promise<boolean> {
	return subtle().verify('HMAC', await hmacKey(key, 'verify'), asBytes(mac), asBytes(data));
}

// ---- X25519 -------------------------------------------------------------------------------------

/** `extractable` only applies to the private half; a public key is always exportable. */
export async function generateX25519(extractable: boolean): Promise<CryptoKeyPair> {
	return (await subtle().generateKey({ name: 'X25519' }, extractable, ['deriveBits'])) as CryptoKeyPair;
}

export async function exportX25519Public(key: CryptoKey): Promise<Bytes> {
	return new Uint8Array(await subtle().exportKey('raw', key));
}

export async function importX25519Public(raw: Uint8Array): Promise<CryptoKey> {
	if (raw.length !== X25519_PUBLIC_LENGTH) throw new CryptoFormatError('X25519 public key must be 32 bytes');
	return subtle().importKey('raw', asBytes(raw), { name: 'X25519' }, true, []);
}

/**
 * The X25519 shared secret. A low-order public key forces the all-zero secret no matter whose
 * private key meets it, which would let a malicious peer pick our secret; the Secure Curves spec
 * tells browsers to refuse it, and we refuse it again here rather than trust every engine did.
 */
export async function x25519(privateKey: CryptoKey, publicKey: CryptoKey): Promise<Bytes> {
	let secret: Bytes;
	try {
		secret = new Uint8Array(await subtle().deriveBits({ name: 'X25519', public: publicKey }, privateKey, 256));
	} catch {
		throw new CryptoFormatError('X25519: the other public key was refused (low-order or invalid)');
	}
	if (secret.every((byte) => byte === 0)) {
		throw new CryptoFormatError('X25519: the other public key was refused (low-order or invalid)');
	}
	return secret;
}

// ---- Ed25519 ------------------------------------------------------------------------------------

export async function generateEd25519(extractable: boolean): Promise<CryptoKeyPair> {
	return (await subtle().generateKey({ name: 'Ed25519' }, extractable, ['sign', 'verify'])) as CryptoKeyPair;
}

export async function exportEd25519Public(key: CryptoKey): Promise<Bytes> {
	return new Uint8Array(await subtle().exportKey('raw', key));
}

export async function importEd25519Public(raw: Uint8Array): Promise<CryptoKey> {
	if (raw.length !== ED25519_PUBLIC_LENGTH) throw new CryptoFormatError('Ed25519 public key must be 32 bytes');
	return subtle().importKey('raw', asBytes(raw), { name: 'Ed25519' }, true, ['verify']);
}

export async function exportPkcs8(privateKey: CryptoKey): Promise<Bytes> {
	return new Uint8Array(await subtle().exportKey('pkcs8', privateKey));
}

export async function importEd25519Private(pkcs8: Uint8Array, extractable: boolean): Promise<CryptoKey> {
	try {
		return await subtle().importKey('pkcs8', asBytes(pkcs8), { name: 'Ed25519' }, extractable, ['sign']);
	} catch {
		throw new CryptoFormatError('Ed25519 private key: not a valid PKCS#8 key');
	}
}

export async function ed25519Sign(privateKey: CryptoKey, message: Uint8Array): Promise<Bytes> {
	return new Uint8Array(await subtle().sign('Ed25519', privateKey, asBytes(message)));
}

export async function ed25519Verify(publicKey: CryptoKey, signature: Uint8Array, message: Uint8Array): Promise<boolean> {
	if (signature.length !== ED25519_SIGNATURE_LENGTH) return false;
	return subtle().verify('Ed25519', publicKey, asBytes(signature), asBytes(message));
}
