// The wire format of an encrypted room message. This is a CONTRACT with the server (phase 2's
// relay reads the header) and with every device's offline data, so change it only by adding a
// new version or algorithm id, never by moving bytes.
//
//   offset size  field
//   0      1     format version (1)
//   1      1     algorithm id (ALG.UPDATE_AES256GCM)
//   2      1     flags: bit 0 = content change (1) or housekeeping (0); bits 1-7 must be 0
//   3      1     kind: 1 update, 2 checkpoint, 3 awareness
//   4      4     key epoch, big-endian
//   8      16    writer device key id
//   24     12    AES-GCM IV
//   36     ...   ciphertext, then the 16-byte tag
//
// The server sees the first 24 bytes and nothing else. It needs the kind (so a read-only viewer's
// update can still be refused, plan section 3), the epoch and writer (to store and relay), and the
// content bit (plan decision 19: "someone changed this note" without reading the note). The whole
// header is authenticated, so the server can read it but can't change it undetected.

import { ALG, FORMAT_VERSION } from './algorithms';
import { type Bytes, readU32be, u32be } from './bytes';
import { DEVICE_KEY_ID_LENGTH } from './deviceKeys';
import { CryptoFormatError } from './errors';
import { GCM_IV_LENGTH, GCM_TAG_LENGTH } from './primitives';

export const FRAME_KIND = {
	/** A Yjs update. */
	UPDATE: 1,
	/** A whole-document snapshot a device posts so the server can drop the log before it. */
	CHECKPOINT: 2,
	/** Presence (cursors, who's here). Relayed, never stored. */
	AWARENESS: 3,
} as const;

export type FrameKind = (typeof FRAME_KIND)[keyof typeof FRAME_KIND];

const FLAG_CONTENT = 0x01;
export const FRAME_HEADER_LENGTH = 24;
export const FRAME_OVERHEAD = FRAME_HEADER_LENGTH + GCM_IV_LENGTH + GCM_TAG_LENGTH;

export interface FrameHeader {
	kind: FrameKind;
	/** Only an update can be a content change; checkpoints and presence never are. */
	content: boolean;
	epoch: number;
	writerKeyId: Bytes;
}

function isFrameKind(value: number): value is FrameKind {
	return value === FRAME_KIND.UPDATE || value === FRAME_KIND.CHECKPOINT || value === FRAME_KIND.AWARENESS;
}

export function encodeFrameHeader(frameHeader: FrameHeader): Bytes {
	if (!isFrameKind(frameHeader.kind)) throw new CryptoFormatError('frame: unknown kind');
	if (frameHeader.content && frameHeader.kind !== FRAME_KIND.UPDATE) {
		throw new CryptoFormatError('frame: only an update can be a content change');
	}
	if (frameHeader.writerKeyId.length !== DEVICE_KEY_ID_LENGTH) throw new CryptoFormatError('frame: writer id must be 16 bytes');
	const out = new Uint8Array(FRAME_HEADER_LENGTH);
	out[0] = FORMAT_VERSION;
	out[1] = ALG.UPDATE_AES256GCM;
	out[2] = frameHeader.content ? FLAG_CONTENT : 0;
	out[3] = frameHeader.kind;
	out.set(u32be(frameHeader.epoch), 4);
	out.set(frameHeader.writerKeyId, 8);
	return out;
}

/** Splits a frame and checks its header. Needs no key: this is exactly what the server can read. */
export function parseFrame(frame: Uint8Array): { header: FrameHeader; headerBytes: Bytes; iv: Bytes; ciphertext: Bytes } {
	if (frame.length < FRAME_OVERHEAD) throw new CryptoFormatError('frame: too short');
	if (frame[0] !== FORMAT_VERSION) throw new CryptoFormatError(`frame: format version ${frame[0]}`);
	if (frame[1] !== ALG.UPDATE_AES256GCM) throw new CryptoFormatError(`frame: algorithm ${frame[1]}`);
	const flags = frame[2];
	if (flags & ~FLAG_CONTENT) throw new CryptoFormatError('frame: unknown flags');
	const kind = frame[3];
	if (!isFrameKind(kind)) throw new CryptoFormatError(`frame: unknown kind ${kind}`);
	const content = (flags & FLAG_CONTENT) !== 0;
	if (content && kind !== FRAME_KIND.UPDATE) throw new CryptoFormatError('frame: only an update can be a content change');
	return {
		header: { kind, content, epoch: readU32be(frame, 4), writerKeyId: frame.slice(8, FRAME_HEADER_LENGTH) },
		headerBytes: frame.slice(0, FRAME_HEADER_LENGTH),
		iv: frame.slice(FRAME_HEADER_LENGTH, FRAME_HEADER_LENGTH + GCM_IV_LENGTH),
		ciphertext: frame.slice(FRAME_HEADER_LENGTH + GCM_IV_LENGTH),
	};
}
