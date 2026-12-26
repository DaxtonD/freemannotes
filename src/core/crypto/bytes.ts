// Byte helpers for the encryption core. Nothing clever lives here, which is the point: every
// transcript, signed message and authenticated header goes through encodeFields, so there is one
// place that decides how a list of values turns into bytes.

/**
 * A Uint8Array backed by a plain ArrayBuffer. WebCrypto refuses SharedArrayBuffer-backed views,
 * and TypeScript (5.7+) tracks the difference, so everything the core hands out is this type.
 */
export type Bytes = Uint8Array<ArrayBuffer>;

/** The same bytes as `data` without copying when they're already ArrayBuffer-backed. */
export function asBytes(data: Uint8Array): Bytes {
	return data.buffer instanceof ArrayBuffer ? (data as Bytes) : new Uint8Array(data);
}

/** `length` bytes from the platform's CSPRNG. Fine up to 65536 bytes, which is all we ever ask. */
export function randomBytes(length: number): Bytes {
	const out = new Uint8Array(length);
	globalThis.crypto.getRandomValues(out);
	return out;
}

export function concatBytes(...parts: Uint8Array[]): Bytes {
	let length = 0;
	for (const part of parts) length += part.length;
	const out = new Uint8Array(length);
	let offset = 0;
	for (const part of parts) {
		out.set(part, offset);
		offset += part.length;
	}
	return out;
}

const encoder = new TextEncoder();

export function utf8(text: string): Bytes {
	return asBytes(encoder.encode(text));
}

export function u32be(value: number): Bytes {
	if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) {
		throw new RangeError(`not a 32-bit unsigned integer: ${value}`);
	}
	const out = new Uint8Array(4);
	new DataView(out.buffer).setUint32(0, value);
	return out;
}

export function readU32be(data: Uint8Array, offset: number): number {
	return new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(offset);
}

/**
 * Compares in time that depends only on the length, so comparing a secret can't be timed byte by
 * byte. Lengths aren't secret anywhere we use this.
 */
export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
	return diff === 0;
}

/** Best effort: JavaScript can't promise no copy survives elsewhere, but ours won't. */
export function wipe(data: Uint8Array | null | undefined): void {
	data?.fill(0);
}

export function toHex(data: Uint8Array): string {
	let out = '';
	for (const byte of data) out += byte.toString(16).padStart(2, '0');
	return out;
}

export function fromHex(hex: string): Bytes {
	if (hex.length % 2 !== 0 || /[^0-9a-f]/i.test(hex)) throw new RangeError('not a hex string');
	const out = new Uint8Array(hex.length / 2);
	for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
	return out;
}

/**
 * A list of labelled values as unambiguous bytes: each label and value is preceded by its length.
 * Two different lists can never encode to the same bytes, which is the property a transcript, a
 * signed message or authenticated data needs (plain concatenation of "ab"+"c" and "a"+"bc" would
 * collide).
 */
export function encodeFields(fields: ReadonlyArray<readonly [string, Uint8Array]>): Bytes {
	const parts: Uint8Array[] = [];
	for (const [label, value] of fields) {
		const labelBytes = utf8(label);
		parts.push(u32be(labelBytes.length), labelBytes, u32be(value.length), value);
	}
	return concatBytes(...parts);
}
