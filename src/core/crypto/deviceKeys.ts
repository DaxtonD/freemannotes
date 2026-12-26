// A device's own keys: what other devices seal workspace and note keys to.
//
// Two halves, because the exchange is hybrid (plan decision 13): X25519 for today, ML-KEM-768 for
// the day someone can break X25519 with a quantum computer and replays everything they recorded.
// - The X25519 private key is a non-extractable CryptoKey: a script can use it but never read it.
// - The ML-KEM secret key is plain bytes, because it comes from a JavaScript library and only the
//   browser can make a key non-extractable. Stealing it alone opens nothing: the X25519 half is
//   still needed. When every browser ships ML-KEM in WebCrypto, new device keys move to it (the
//   algorithm id in the encoding says which kind a key is).

import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';
import { ALG, expectHeader, header, label } from './algorithms';
import { type Bytes, concatBytes } from './bytes';
import { CryptoFormatError } from './errors';
import { X25519_PUBLIC_LENGTH, exportX25519Public, generateX25519, sha256 } from './primitives';

export const MLKEM768_PUBLIC_LENGTH = 1184;
export const MLKEM768_SECRET_LENGTH = 2400;
export const DEVICE_KEY_ID_LENGTH = 16;
export const ENCODED_DEVICE_KEYS_LENGTH = 2 + X25519_PUBLIC_LENGTH + MLKEM768_PUBLIC_LENGTH;

export interface DevicePublicKeys {
	x25519: Bytes;
	mlkem: Bytes;
}

export interface DeviceKeys {
	public: DevicePublicKeys;
	/** The public keys exactly as stored on the server and signed by the owner's identity. */
	encoded: Bytes;
	/** 16 bytes derived from the public keys: names this device in frames and key rows. */
	keyId: Bytes;
	/** Non-extractable. */
	x25519Private: CryptoKey;
	/** Plain bytes; see the note at the top. */
	mlkemSecret: Bytes;
}

export function encodeDevicePublicKeys(keys: DevicePublicKeys): Bytes {
	if (keys.x25519.length !== X25519_PUBLIC_LENGTH || keys.mlkem.length !== MLKEM768_PUBLIC_LENGTH) {
		throw new CryptoFormatError('device keys: wrong key lengths');
	}
	return concatBytes(header(ALG.DEVICE_KEYS_X25519_MLKEM768), keys.x25519, keys.mlkem);
}

export function decodeDevicePublicKeys(encoded: Uint8Array): DevicePublicKeys {
	expectHeader(encoded, ALG.DEVICE_KEYS_X25519_MLKEM768, 'device keys');
	if (encoded.length !== ENCODED_DEVICE_KEYS_LENGTH) throw new CryptoFormatError('device keys: wrong length');
	return {
		x25519: encoded.slice(2, 2 + X25519_PUBLIC_LENGTH),
		mlkem: encoded.slice(2 + X25519_PUBLIC_LENGTH),
	};
}

/**
 * A short name for a device that is derived from its keys, so it can't drift from them: whoever
 * names a device by this id is naming those exact keys.
 */
export async function deviceKeyIdOf(encoded: Uint8Array): Promise<Bytes> {
	return (await sha256(concatBytes(label('device-key-id'), encoded))).slice(0, DEVICE_KEY_ID_LENGTH);
}

export async function generateDeviceKeys(): Promise<DeviceKeys> {
	const x = await generateX25519(false);
	// No seed passed: the library draws 64 bytes from crypto.getRandomValues itself.
	const kem = ml_kem768.keygen();
	const publicKeys: DevicePublicKeys = { x25519: await exportX25519Public(x.publicKey), mlkem: kem.publicKey };
	const encoded = encodeDevicePublicKeys(publicKeys);
	return {
		public: publicKeys,
		encoded,
		keyId: await deviceKeyIdOf(encoded),
		x25519Private: x.privateKey,
		mlkemSecret: kem.secretKey,
	};
}
