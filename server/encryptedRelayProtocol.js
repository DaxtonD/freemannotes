'use strict';

// The encrypted relay's wire format (server/encryptedRelay.js), the server's copy. The app's copy is
// src/core/encryptedRelay/protocol.ts; tests/encrypted-relay-protocol.test.js encodes with each and
// decodes with the other, so they can't drift.
//
// Every message is one binary WebSocket message:
//
//   byte 0      message type (below)
//   bytes 1-4   length of the head, big-endian
//   then        the head: a small UTF-8 JSON object (sequence numbers, flags)
//   then        the body: an encrypted frame (src/core/crypto/frames.ts), or nothing
//
// The server reads heads and the 24-byte cleartext frame header. It never sees inside a body.
//
// App -> server
//   HELLO       { v, generation, after }  "I hold checkpoint <generation> and every update up to
//                                          <after>". Always the first message.
//   UPDATE      { ref } + frame (kind UPDATE)        store and relay; answered with ACK
//   AWARENESS   {} + frame (kind AWARENESS)          relay only, never stored
//   CHECKPOINT  { ref, covers } + frame (kind CHECKPOINT)
//                                                    a whole-document snapshot covering every update
//                                                    up to <covers>; answered CHECKPOINT_ACK or NACK
// Server -> app
//   CATCHUP     { from, reset, generation, covers } [+ frame]
//                                                    always first: updates follow from <from>. With
//                                                    reset, the app drops what it believed the server
//                                                    held and starts from the stored checkpoint
//                                                    (attached, if there is one) covering <covers>.
//   LOG         { seq } + frame                      one stored update, in sequence order, no gaps
//   SYNCED      { lastSeq, generation, reset, readOnly, logCount }
//                                                    caught up; live from here on
//   ACK         { ref, seq }                         your UPDATE is stored as <seq>
//   AWARENESS   {} + frame                           someone's presence
//   CHECKPOINT_ACK { ref, generation, covers }
//   NACK        { ref, reason }                      your CHECKPOINT wasn't stored (someone else's won)

const PROTOCOL_VERSION = 1;

const MESSAGE = Object.freeze({
	HELLO: 0x01,
	UPDATE: 0x02,
	AWARENESS: 0x03,
	CHECKPOINT: 0x04,
	CATCHUP: 0x11,
	LOG: 0x12,
	SYNCED: 0x13,
	ACK: 0x14,
	PEER_AWARENESS: 0x15,
	CHECKPOINT_ACK: 0x16,
	NACK: 0x17,
});

const MAX_HEAD_BYTES = 4096;
/** A checkpoint of a long note can be a few megabytes; anything near this is not a note. */
const MAX_FRAME_BYTES = 16 * 1024 * 1024;
const MAX_MESSAGE_BYTES = 1 + 4 + MAX_HEAD_BYTES + MAX_FRAME_BYTES;

// The frame header, as src/core/crypto/frames.ts writes it. Only what the server may read.
const FRAME_FORMAT_VERSION = 1;
const FRAME_ALG_UPDATE = 0x01;
const FRAME_HEADER_LENGTH = 24;
const FRAME_MIN_LENGTH = FRAME_HEADER_LENGTH + 12 + 16;
const FRAME_FLAG_CONTENT = 0x01;
const FRAME_KIND = Object.freeze({ UPDATE: 1, CHECKPOINT: 2, AWARENESS: 3 });

class RelayProtocolError extends Error {
	constructor(message) {
		super(message);
		this.name = 'RelayProtocolError';
	}
}

/** @param {number} type @param {object} head @param {Uint8Array} [body] */
function encodeMessage(type, head, body) {
	const headBytes = Buffer.from(JSON.stringify(head ?? {}), 'utf8');
	if (headBytes.length > MAX_HEAD_BYTES) throw new RelayProtocolError('head too large');
	const bodyLength = body ? body.length : 0;
	const out = Buffer.allocUnsafe(1 + 4 + headBytes.length + bodyLength);
	out[0] = type;
	out.writeUInt32BE(headBytes.length, 1);
	headBytes.copy(out, 5);
	if (body) out.set(body, 5 + headBytes.length);
	return out;
}

/** @returns {{ type: number, head: Record<string, unknown>, body: Uint8Array }} */
function decodeMessage(data) {
	const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
	if (bytes.length < 5) throw new RelayProtocolError('message too short');
	if (bytes.length > MAX_MESSAGE_BYTES) throw new RelayProtocolError('message too large');
	const view = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const headLength = view.readUInt32BE(1);
	if (headLength > MAX_HEAD_BYTES || 5 + headLength > bytes.length) throw new RelayProtocolError('bad head length');
	let head;
	try {
		head = JSON.parse(view.subarray(5, 5 + headLength).toString('utf8'));
	} catch {
		throw new RelayProtocolError('head is not JSON');
	}
	if (!head || typeof head !== 'object' || Array.isArray(head)) throw new RelayProtocolError('head is not an object');
	const body = bytes.subarray(5 + headLength);
	if (body.length > MAX_FRAME_BYTES) throw new RelayProtocolError('frame too large');
	return { type: bytes[0], head, body };
}

/**
 * The cleartext header of an encrypted frame, checked the way the app checks it. Everything the
 * server learns about a frame comes from here.
 * @returns {{ kind: number, content: boolean, epoch: number, writerKeyId: Buffer }}
 */
function readFrameHeader(frame) {
	if (!(frame instanceof Uint8Array) || frame.length < FRAME_MIN_LENGTH) throw new RelayProtocolError('frame too short');
	if (frame[0] !== FRAME_FORMAT_VERSION || frame[1] !== FRAME_ALG_UPDATE) throw new RelayProtocolError('unknown frame format');
	const flags = frame[2];
	if (flags & ~FRAME_FLAG_CONTENT) throw new RelayProtocolError('unknown frame flags');
	const kind = frame[3];
	if (kind !== FRAME_KIND.UPDATE && kind !== FRAME_KIND.CHECKPOINT && kind !== FRAME_KIND.AWARENESS) {
		throw new RelayProtocolError('unknown frame kind');
	}
	const content = (flags & FRAME_FLAG_CONTENT) !== 0;
	if (content && kind !== FRAME_KIND.UPDATE) throw new RelayProtocolError('only an update can be a content change');
	const view = Buffer.from(frame.buffer, frame.byteOffset, frame.byteLength);
	return { kind, content, epoch: view.readUInt32BE(4), writerKeyId: Buffer.from(view.subarray(8, FRAME_HEADER_LENGTH)) };
}

/** A non-negative safe integer, or throws: sequence numbers and refs come from strangers. */
function wholeNumber(value, name) {
	if (!Number.isSafeInteger(value) || value < 0) throw new RelayProtocolError(`${name} must be a whole number`);
	return value;
}

module.exports = {
	FRAME_KIND,
	MAX_FRAME_BYTES,
	MAX_MESSAGE_BYTES,
	MESSAGE,
	PROTOCOL_VERSION,
	RelayProtocolError,
	decodeMessage,
	encodeMessage,
	readFrameHeader,
	wholeNumber,
};
