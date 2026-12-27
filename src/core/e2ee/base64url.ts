// base64url without padding, the form server/e2eeKeys.js reads (and checks by round trip, so this
// must produce exactly one spelling for each byte string).

import { type Bytes, asBytes } from '../crypto/bytes';
import { CryptoFormatError } from '../crypto/errors';

export function toBase64Url(data: Uint8Array): string {
	let binary = '';
	for (let offset = 0; offset < data.length; offset += 0x8000) {
		binary += String.fromCharCode(...data.subarray(offset, offset + 0x8000));
	}
	return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(text: string): Bytes {
	if (typeof text !== 'string' || !/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) {
		throw new CryptoFormatError('base64url: malformed');
	}
	const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
	const binary = atob(padded);
	const out = new Uint8Array(binary.length);
	for (let index = 0; index < binary.length; index += 1) out[index] = binary.charCodeAt(index);
	// Stray bits in the last character would decode to the same bytes as a different string.
	if (toBase64Url(out) !== text) throw new CryptoFormatError('base64url: not canonical');
	return asBytes(out);
}
