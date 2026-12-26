'use strict';

// The encrypted relay's wire format exists twice: server/encryptedRelayProtocol.js (CommonJS, for the
// server) and src/core/encryptedRelay/protocol.ts (for the app), plus the frame header the server
// reads and src/core/crypto/frames.ts writes. Each is checked against the other here, so a change to
// one side that the other doesn't know about fails before it reaches a device.
//
// Run individually:  node --test tests/encrypted-relay-protocol.test.js

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const server = require('../server/encryptedRelayProtocol');
const client = require('../src/core/encryptedRelay/protocol.ts');
const { FRAME_KIND, parseFrame } = require('../src/core/crypto/frames.ts');
const { RoomCipher } = require('../src/core/crypto/updateCipher.ts');
const { generateContentKey } = require('../src/core/crypto/contentKeys.ts');
const { randomBytes, toHex } = require('../src/core/crypto/bytes.ts');

describe('relay wire format, server and app alike', () => {
	it('both sides number the messages the same', () => {
		assert.deepEqual({ ...server.MESSAGE }, { ...client.MESSAGE });
		assert.equal(server.PROTOCOL_VERSION, client.PROTOCOL_VERSION);
		assert.deepEqual({ ...server.FRAME_KIND }, { ...FRAME_KIND });
	});

	it('what one encodes, the other decodes', () => {
		const body = randomBytes(100);
		const fromServer = client.decodeMessage(new Uint8Array(server.encodeMessage(server.MESSAGE.LOG, { seq: 7 }, body)));
		assert.equal(fromServer.type, client.MESSAGE.LOG);
		assert.deepEqual(fromServer.head, { seq: 7 });
		assert.equal(toHex(fromServer.body), toHex(body));

		const fromApp = server.decodeMessage(client.encodeMessage(client.MESSAGE.HELLO, { v: 1, generation: 2, after: 9 }));
		assert.equal(fromApp.type, server.MESSAGE.HELLO);
		assert.deepEqual(fromApp.head, { v: 1, generation: 2, after: 9 });
		assert.equal(fromApp.body.length, 0);
	});

	it('both refuse the same malformed messages', () => {
		const bad = [
			new Uint8Array([1, 0, 0]),
			new Uint8Array([1, 0, 0, 0, 9, 0x7b]),
			new Uint8Array([1, 0, 0, 0, 1, 0x7b]),
			new Uint8Array([1, 0, 0, 0, 2, 0x5b, 0x5d]),
			new Uint8Array([1, 0xff, 0xff, 0xff, 0xff]),
		];
		for (const message of bad) {
			assert.throws(() => server.decodeMessage(message), server.RelayProtocolError);
			assert.throws(() => client.decodeMessage(message));
		}
	});

	it('the server reads exactly the frame header the app writes', async () => {
		const cipher = new RoomCipher('ws:note', () => generateContentKey());
		const writer = randomBytes(16);
		for (const [kind, content] of [[FRAME_KIND.UPDATE, true], [FRAME_KIND.UPDATE, false], [FRAME_KIND.CHECKPOINT, false], [FRAME_KIND.AWARENESS, false]]) {
			const frame = await cipher.encrypt({ kind, content, epoch: 3, writerKeyId: writer, plaintext: randomBytes(20) });
			const seenByServer = server.readFrameHeader(frame);
			const seenByApp = parseFrame(frame).header;
			assert.deepEqual(
				{ kind: seenByServer.kind, content: seenByServer.content, epoch: seenByServer.epoch, writer: toHex(seenByServer.writerKeyId) },
				{ kind: seenByApp.kind, content: seenByApp.content, epoch: seenByApp.epoch, writer: toHex(seenByApp.writerKeyId) },
			);
		}
	});

	it('the server refuses frame headers the app would refuse', async () => {
		const frame = await new RoomCipher('ws:note', () => generateContentKey()).encrypt({
			kind: FRAME_KIND.CHECKPOINT,
			content: false,
			epoch: 0,
			writerKeyId: randomBytes(16),
			plaintext: randomBytes(20),
		});
		const flip = (index, mask = 1) => {
			const copy = new Uint8Array(frame);
			copy[index] ^= mask;
			return copy;
		};
		for (const broken of [flip(0), flip(1), flip(2), flip(2, 0x02), flip(3, 0x0c), frame.subarray(0, 40)]) {
			assert.throws(() => server.readFrameHeader(broken), server.RelayProtocolError);
			assert.throws(() => parseFrame(broken));
		}
	});

	it('sequence numbers from strangers must be whole numbers', () => {
		for (const value of [-1, 1.5, '3', null, Number.MAX_SAFE_INTEGER + 1]) {
			assert.throws(() => server.wholeNumber(value, 'seq'), server.RelayProtocolError);
			assert.throws(() => client.wholeNumber(value, 'seq'));
		}
		assert.equal(server.wholeNumber(0, 'seq'), 0);
		assert.equal(client.wholeNumber(42, 'seq'), 42);
	});
});
