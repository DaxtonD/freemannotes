// Encrypting and decrypting one room's messages (frames.ts has the layout).
//
// Every writer device encrypts under its own subkey, HKDF(note key, salt = its device key id).
// AES-GCM falls apart if one key ever sees the same IV twice (it leaks the XOR of two plaintexts
// and lets anyone forge messages), and several devices picking random IVs under ONE shared key
// is a real if small risk over years of typing. With a key per writer, each device has its own
// IV space, and random 96-bit IVs stay far inside the safe limit (2^32 messages per key).
//
// The room id is bound into the authenticated data, so the server can't replay one note's update
// into another note. Use the canonical `<workspaceId>:<noteId>`, never a shared-placement alias:
// both sides of a share must compute the same bytes.
//
// What this can't stop, written down rather than discovered (plan section 2): anyone holding the
// note key can write a frame claiming another device's id. Edits aren't signed in v1.

import { label } from './algorithms';
import { type Bytes, concatBytes, encodeFields, randomBytes, toHex, u32be, utf8 } from './bytes';
import { DecryptionError } from './errors';
import { type FrameHeader, type FrameKind, encodeFrameHeader, parseFrame } from './frames';
import { AES_KEY_LENGTH, GCM_IV_LENGTH, aesGcmDecrypt, aesGcmEncrypt, hkdf, importAesGcmKey } from './primitives';

export async function deriveWriterKey(noteKey: Uint8Array, epoch: number, writerKeyId: Uint8Array): Promise<CryptoKey> {
	const raw = await hkdf(
		noteKey,
		writerKeyId,
		encodeFields([
			['label', label('update')],
			['epoch', u32be(epoch)],
		]),
		AES_KEY_LENGTH,
	);
	return importAesGcmKey(raw);
}

/**
 * One room's cipher. Holds derived writer keys so a burst of updates doesn't re-run HKDF for
 * each. `noteKeyForEpoch` returns the room's key for an epoch, or null if this device doesn't have
 * it (a frame from before it joined, or from after it was removed).
 */
export class RoomCipher {
	private readonly writerKeys = new Map<string, Promise<CryptoKey>>();
	private readonly roomId: string;
	private readonly noteKeyForEpoch: (epoch: number) => Uint8Array | null;

	constructor(roomId: string, noteKeyForEpoch: (epoch: number) => Uint8Array | null) {
		this.roomId = roomId;
		this.noteKeyForEpoch = noteKeyForEpoch;
	}

	/** Whether this device holds the room's key for `epoch` at all (as opposed to a frame being bad). */
	hasKeyForEpoch(epoch: number): boolean {
		return this.noteKeyForEpoch(epoch) !== null;
	}

	private writerKey(epoch: number, writerKeyId: Uint8Array): Promise<CryptoKey> {
		const cacheKey = `${epoch}:${toHex(writerKeyId)}`;
		let pending = this.writerKeys.get(cacheKey);
		if (!pending) {
			const noteKey = this.noteKeyForEpoch(epoch);
			if (!noteKey) return Promise.reject(new DecryptionError(`room ${this.roomId}: no key for epoch ${epoch}`));
			pending = deriveWriterKey(noteKey, epoch, writerKeyId);
			// A failure isn't remembered: the next frame gets a fresh attempt.
			pending.catch(() => this.writerKeys.delete(cacheKey));
			this.writerKeys.set(cacheKey, pending);
		}
		return pending;
	}

	private aad(headerBytes: Uint8Array): Bytes {
		return concatBytes(headerBytes, encodeFields([['room', utf8(this.roomId)]]));
	}

	async encrypt(args: { kind: FrameKind; content: boolean; epoch: number; writerKeyId: Uint8Array; plaintext: Uint8Array }): Promise<Bytes> {
		const frameHeader: FrameHeader = {
			kind: args.kind,
			content: args.content,
			epoch: args.epoch,
			writerKeyId: concatBytes(args.writerKeyId),
		};
		const headerBytes = encodeFrameHeader(frameHeader);
		const iv = randomBytes(GCM_IV_LENGTH);
		const key = await this.writerKey(args.epoch, args.writerKeyId);
		const ciphertext = await aesGcmEncrypt(key, iv, args.plaintext, this.aad(headerBytes));
		return concatBytes(headerBytes, iv, ciphertext);
	}

	async decrypt(frame: Uint8Array): Promise<{ header: FrameHeader; plaintext: Bytes }> {
		const parsed = parseFrame(frame);
		const key = await this.writerKey(parsed.header.epoch, parsed.header.writerKeyId);
		const plaintext = await aesGcmDecrypt(key, parsed.iv, parsed.ciphertext, this.aad(parsed.headerBytes), `room ${this.roomId}`);
		return { header: parsed.header, plaintext };
	}
}
