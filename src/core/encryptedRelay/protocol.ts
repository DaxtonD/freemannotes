// The encrypted relay's wire format, the app's copy. The server's copy, with the full description of
// every message, is server/encryptedRelayProtocol.js; tests/encrypted-relay-protocol.test.js encodes
// with each and decodes with the other so the two can't drift.
//
//   byte 0      message type
//   bytes 1-4   length of the head, big-endian
//   then        the head: a small UTF-8 JSON object
//   then        the body: an encrypted frame (src/core/crypto/frames.ts), or nothing

export const PROTOCOL_VERSION = 1;

export const MESSAGE = {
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
} as const;

export type MessageType = (typeof MESSAGE)[keyof typeof MESSAGE];

const MAX_HEAD_BYTES = 4096;

export interface RelayMessage {
	type: number;
	head: Record<string, unknown>;
	body: Uint8Array<ArrayBuffer>;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function encodeMessage(type: MessageType, head: Record<string, unknown>, body?: Uint8Array): Uint8Array<ArrayBuffer> {
	const headBytes = encoder.encode(JSON.stringify(head));
	if (headBytes.length > MAX_HEAD_BYTES) throw new Error('relay: head too large');
	const out = new Uint8Array(5 + headBytes.length + (body ? body.length : 0));
	out[0] = type;
	new DataView(out.buffer).setUint32(1, headBytes.length);
	out.set(headBytes, 5);
	if (body) out.set(body, 5 + headBytes.length);
	return out;
}

/** Throws on anything malformed: the connection is then not to be trusted for the rest of its life. */
export function decodeMessage(data: ArrayBuffer | Uint8Array): RelayMessage {
	const bytes = data instanceof Uint8Array ? new Uint8Array(data) : new Uint8Array(data);
	if (bytes.length < 5) throw new Error('relay: message too short');
	const headLength = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(1);
	if (headLength > MAX_HEAD_BYTES || 5 + headLength > bytes.length) throw new Error('relay: bad head length');
	const head = JSON.parse(decoder.decode(bytes.subarray(5, 5 + headLength))) as unknown;
	if (!head || typeof head !== 'object' || Array.isArray(head)) throw new Error('relay: head is not an object');
	return { type: bytes[0], head: head as Record<string, unknown>, body: bytes.slice(5 + headLength) };
}

/** A head field that must be a non-negative safe integer (sequence numbers, refs). */
export function wholeNumber(value: unknown, name: string): number {
	if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error(`relay: ${name} must be a whole number`);
	return value;
}
