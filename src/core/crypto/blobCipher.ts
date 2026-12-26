// Encrypting attachments in chunks (plan section 4). A 100 MB PDF can't be encrypted in one go on
// a mid-range phone, so the file is cut into fixed-size chunks, each sealed on its own, and both
// directions can stream.
//
// The construction is STREAM (Hoang, Reyhanitabar, Rogaway and Vizár): every blob gets its own key
// from the note key and a random 16-byte salt, and chunk i's IV is i plus a "last chunk" flag.
// That stops the three things a server could otherwise do to a stream:
// - reorder chunks: chunk i only opens with IV i;
// - drop the end: the real last chunk is the only one sealed with the flag set, so a stream that
//   stops early has no valid last chunk;
// - swap in another blob: a different salt or binding gives a different key.
//
// Layout: header (28 bytes), then chunks of chunkSize + 16 bytes, the last one shorter or equal.
//   0 version, 1 algorithm, 2-3 reserved (0), 4-7 epoch, 8-11 chunk size, 12-27 salt

import { ALG, FORMAT_VERSION, expectHeader, label } from './algorithms';
import { type Bytes, concatBytes, encodeFields, randomBytes, readU32be, u32be, utf8 } from './bytes';
import { CryptoFormatError, DecryptionError } from './errors';
import { AES_KEY_LENGTH, GCM_IV_LENGTH, GCM_TAG_LENGTH, aesGcmDecrypt, aesGcmEncrypt, hkdf, importAesGcmKey } from './primitives';

export const DEFAULT_CHUNK_SIZE = 64 * 1024;
const MIN_CHUNK_SIZE = 1024;
// The decryptor allocates one chunk at a time; a forged header mustn't make that enormous.
const MAX_CHUNK_SIZE = 4 * 1024 * 1024;
const SALT_LENGTH = 16;
export const BLOB_HEADER_LENGTH = 12 + SALT_LENGTH;

/**
 * `binding` names the attachment (its id, say): the same bytes can't be served as a different
 * attachment of the same note, because a different binding derives a different key.
 */
async function blobKey(noteKey: Uint8Array, salt: Uint8Array, binding: string): Promise<CryptoKey> {
	if (!binding) throw new CryptoFormatError('blob: no binding');
	const raw = await hkdf(
		noteKey,
		salt,
		encodeFields([
			['label', label('blob')],
			['binding', utf8(binding)],
		]),
		AES_KEY_LENGTH,
	);
	return importAesGcmKey(raw);
}

function chunkIv(index: number, isLast: boolean): Bytes {
	const iv = new Uint8Array(GCM_IV_LENGTH);
	iv.set(u32be(index), 7);
	iv[11] = isLast ? 1 : 0;
	return iv;
}

function checkChunkSize(chunkSize: number): void {
	if (!Number.isInteger(chunkSize) || chunkSize < MIN_CHUNK_SIZE || chunkSize > MAX_CHUNK_SIZE) {
		throw new CryptoFormatError(`blob: chunk size ${chunkSize} out of range`);
	}
}

export class BlobEncryptor {
	readonly header: Bytes;
	readonly chunkSize: number;
	private readonly key: CryptoKey;
	private index = 0;
	private finished = false;

	private constructor(header: Bytes, chunkSize: number, key: CryptoKey) {
		this.header = header;
		this.chunkSize = chunkSize;
		this.key = key;
	}

	static async create(args: { noteKey: Uint8Array; epoch: number; binding: string; chunkSize?: number }): Promise<BlobEncryptor> {
		const chunkSize = args.chunkSize ?? DEFAULT_CHUNK_SIZE;
		checkChunkSize(chunkSize);
		const salt = randomBytes(SALT_LENGTH);
		const header = concatBytes(Uint8Array.of(FORMAT_VERSION, ALG.BLOB_AES256GCM_CHUNKED, 0, 0), u32be(args.epoch), u32be(chunkSize), salt);
		return new BlobEncryptor(header, chunkSize, await blobKey(args.noteKey, salt, args.binding));
	}

	/** Every chunk but the last must be exactly chunkSize; the last may be anything up to it, even empty. */
	async encryptChunk(plaintext: Uint8Array, isLast: boolean): Promise<Bytes> {
		if (this.finished) throw new CryptoFormatError('blob: chunk after the last one');
		if (isLast ? plaintext.length > this.chunkSize : plaintext.length !== this.chunkSize) {
			throw new CryptoFormatError('blob: wrong chunk length');
		}
		const sealed = await aesGcmEncrypt(this.key, chunkIv(this.index, isLast), plaintext, this.header);
		this.index++;
		this.finished = isLast;
		return sealed;
	}
}

export function parseBlobHeader(data: Uint8Array): { epoch: number; chunkSize: number; salt: Bytes; headerBytes: Bytes } {
	expectHeader(data, ALG.BLOB_AES256GCM_CHUNKED, 'blob');
	if (data.length < BLOB_HEADER_LENGTH) throw new CryptoFormatError('blob: header too short');
	if (data[2] !== 0 || data[3] !== 0) throw new CryptoFormatError('blob: unknown header bits');
	const chunkSize = readU32be(data, 8);
	checkChunkSize(chunkSize);
	return {
		epoch: readU32be(data, 4),
		chunkSize,
		salt: data.slice(12, BLOB_HEADER_LENGTH),
		headerBytes: data.slice(0, BLOB_HEADER_LENGTH),
	};
}

export class BlobDecryptor {
	readonly chunkSize: number;
	private readonly key: CryptoKey;
	private readonly headerBytes: Bytes;
	private index = 0;
	private finished = false;

	private constructor(headerBytes: Bytes, chunkSize: number, key: CryptoKey) {
		this.headerBytes = headerBytes;
		this.chunkSize = chunkSize;
		this.key = key;
	}

	static async create(args: { header: Uint8Array; binding: string; noteKeyForEpoch: (epoch: number) => Uint8Array | null }): Promise<BlobDecryptor> {
		const parsed = parseBlobHeader(args.header);
		const noteKey = args.noteKeyForEpoch(parsed.epoch);
		if (!noteKey) throw new DecryptionError(`blob: no key for epoch ${parsed.epoch}`);
		return new BlobDecryptor(parsed.headerBytes, parsed.chunkSize, await blobKey(noteKey, parsed.salt, args.binding));
	}

	/** The caller says whether this is the last chunk: it is when nothing follows it in the stream. */
	async decryptChunk(sealed: Uint8Array, isLast: boolean): Promise<Bytes> {
		if (this.finished) throw new CryptoFormatError('blob: data after the last chunk');
		const full = this.chunkSize + GCM_TAG_LENGTH;
		if (isLast ? sealed.length < GCM_TAG_LENGTH || sealed.length > full : sealed.length !== full) {
			throw new CryptoFormatError('blob: wrong chunk length');
		}
		const plaintext = await aesGcmDecrypt(this.key, chunkIv(this.index, isLast), sealed, this.headerBytes, `blob chunk ${this.index}`);
		this.index++;
		this.finished = isLast;
		return plaintext;
	}

	/** Call at the end of the stream: throws if the last chunk never came. */
	finish(): void {
		if (!this.finished) throw new DecryptionError('blob: the stream ended before its last chunk');
	}
}

/** Whole-buffer convenience over BlobEncryptor: header followed by every chunk. */
export async function encryptBlob(args: { noteKey: Uint8Array; epoch: number; binding: string; data: Uint8Array; chunkSize?: number }): Promise<Bytes> {
	const encryptor = await BlobEncryptor.create(args);
	const parts: Uint8Array[] = [encryptor.header];
	const count = Math.max(1, Math.ceil(args.data.length / encryptor.chunkSize));
	for (let i = 0; i < count; i++) {
		const chunk = args.data.subarray(i * encryptor.chunkSize, (i + 1) * encryptor.chunkSize);
		parts.push(await encryptor.encryptChunk(chunk, i === count - 1));
	}
	return concatBytes(...parts);
}

export async function decryptBlob(args: { binding: string; data: Uint8Array; noteKeyForEpoch: (epoch: number) => Uint8Array | null }): Promise<Bytes> {
	const decryptor = await BlobDecryptor.create({ header: args.data, binding: args.binding, noteKeyForEpoch: args.noteKeyForEpoch });
	const body = args.data.subarray(BLOB_HEADER_LENGTH);
	const sealedChunk = decryptor.chunkSize + GCM_TAG_LENGTH;
	if (body.length < GCM_TAG_LENGTH) throw new CryptoFormatError('blob: no chunks');
	const count = Math.ceil(body.length / sealedChunk);
	const parts: Uint8Array[] = [];
	for (let i = 0; i < count; i++) {
		parts.push(await decryptor.decryptChunk(body.subarray(i * sealedChunk, (i + 1) * sealedChunk), i === count - 1));
	}
	decryptor.finish();
	return concatBytes(...parts);
}
