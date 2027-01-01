'use strict';

// Encrypted room messages and attachments (src/core/crypto/frames.ts, updateCipher.ts,
// blobCipher.ts). The server stores and relays these and reads only the frame header, so the
// tests check both halves: what it CAN read without a key, and that changing anything (header
// included) makes a frame fail to open on every device.
//
// Run individually:  node --test tests/crypto-frames.test.js

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { FRAME_KIND, FRAME_OVERHEAD, encodeFrameHeader, parseFrame } = require('../src/core/crypto/frames.ts');
const { RoomCipher } = require('../src/core/crypto/updateCipher.ts');
const blob = require('../src/core/crypto/blobCipher.ts');
const { generateContentKey } = require('../src/core/crypto/contentKeys.ts');
const { concatBytes, randomBytes, toHex, utf8 } = require('../src/core/crypto/bytes.ts');
const { CryptoFormatError, DecryptionError } = require('../src/core/crypto/errors.ts');

function flip(bytes, index, mask = 0x01) {
	const copy = new Uint8Array(bytes);
	copy[index] ^= mask;
	return copy;
}

const ROOM = 'ws-1:note-1';

function cipherWithKeys(keysByEpoch, room = ROOM) {
	return new RoomCipher(room, (epoch) => keysByEpoch[epoch] ?? null);
}

describe('encrypted room frames', () => {
	const noteKey = generateContentKey();
	const phone = randomBytes(16);
	const laptop = randomBytes(16);
	const update = (cipher, plaintext, extra = {}) =>
		cipher.encrypt({ kind: FRAME_KIND.UPDATE, content: true, epoch: 0, writerKeyId: phone, plaintext, ...extra });

	it('round-trips, and every device holding the note key reads every writer', async () => {
		const onPhone = cipherWithKeys({ 0: noteKey });
		const onLaptop = cipherWithKeys({ 0: noteKey });
		const frame = await update(onPhone, utf8('yjs update bytes'));
		const opened = await onLaptop.decrypt(frame);
		assert.equal(new TextDecoder().decode(opened.plaintext), 'yjs update bytes');
		assert.equal(toHex(opened.header.writerKeyId), toHex(phone));

		const reply = await update(onLaptop, utf8('reply'), { writerKeyId: laptop });
		assert.equal(new TextDecoder().decode((await onPhone.decrypt(reply)).plaintext), 'reply');
	});

	it('shows the server the header, and only the header', async () => {
		const frame = await update(cipherWithKeys({ 0: noteKey }), utf8('secret text'), { epoch: 0, content: false });
		const { header, ciphertext } = parseFrame(frame);
		assert.deepEqual({ ...header, writerKeyId: toHex(header.writerKeyId) }, {
			kind: FRAME_KIND.UPDATE,
			content: false,
			epoch: 0,
			writerKeyId: toHex(phone),
		});
		assert.equal(frame.length, FRAME_OVERHEAD + 'secret text'.length);
		assert.equal(Buffer.from(ciphertext).includes(Buffer.from('secret')), false);
	});

	it('won\'t open if the server changes any header field or replays it into another note', async () => {
		const frame = await update(cipherWithKeys({ 0: noteKey }), utf8('x'));
		const cipher = cipherWithKeys({ 0: noteKey, 1: noteKey });
		// The content bit, the kind, the epoch, the writer: all authenticated.
		await assert.rejects(cipher.decrypt(flip(frame, 2)), DecryptionError);
		const housekeeping = await update(cipherWithKeys({ 0: noteKey }), utf8('x'), { content: false });
		await assert.rejects(cipher.decrypt(flip(housekeeping, 3, 0x03)), DecryptionError);
		await assert.rejects(cipher.decrypt(flip(frame, 7)), DecryptionError);
		await assert.rejects(cipher.decrypt(flip(frame, 8)), DecryptionError);
		// The IV, the ciphertext and the tag.
		for (const index of [24, 36, frame.length - 1]) {
			await assert.rejects(cipher.decrypt(flip(frame, index)), DecryptionError);
		}
		await assert.rejects(cipherWithKeys({ 0: noteKey }, 'ws-1:note-2').decrypt(frame), DecryptionError);
	});

	it('needs the key for the frame\'s epoch', async () => {
		const epoch1Key = generateContentKey();
		const frame = await update(cipherWithKeys({ 1: epoch1Key }), utf8('after rotation'), { epoch: 1 });
		assert.equal(new TextDecoder().decode((await cipherWithKeys({ 0: noteKey, 1: epoch1Key }).decrypt(frame)).plaintext), 'after rotation');
		// A removed member keeps epoch 0's key and nothing newer.
		await assert.rejects(cipherWithKeys({ 0: noteKey }).decrypt(frame), DecryptionError);
		await assert.rejects(cipherWithKeys({ 1: noteKey }).decrypt(frame), DecryptionError);
	});

	it('only lets an update be a content change, and refuses malformed frames', async () => {
		const cipher = cipherWithKeys({ 0: noteKey });
		await assert.rejects(update(cipher, utf8('x'), { kind: FRAME_KIND.CHECKPOINT, content: true }), CryptoFormatError);
		await assert.rejects(update(cipher, utf8('x'), { kind: 9 }), CryptoFormatError);
		await assert.rejects(update(cipher, utf8('x'), { writerKeyId: randomBytes(15) }), CryptoFormatError);

		const checkpoint = await update(cipher, utf8('snapshot'), { kind: FRAME_KIND.CHECKPOINT, content: false });
		assert.throws(() => parseFrame(flip(checkpoint, 2)), CryptoFormatError);
		const frame = await update(cipher, utf8('x'));
		assert.throws(() => parseFrame(flip(frame, 2, 0x02)), CryptoFormatError);
		assert.throws(() => parseFrame(flip(frame, 0)), CryptoFormatError);
		assert.throws(() => parseFrame(flip(frame, 1)), CryptoFormatError);
		assert.throws(() => parseFrame(frame.subarray(0, FRAME_OVERHEAD - 1)), CryptoFormatError);
		assert.throws(() => encodeFrameHeader({ kind: FRAME_KIND.AWARENESS, content: true, epoch: 0, writerKeyId: phone }), CryptoFormatError);
	});

	it('gives two writers different ciphertext for the same bytes', async () => {
		const cipher = cipherWithKeys({ 0: noteKey });
		const a = await update(cipher, utf8('same'));
		const b = await update(cipher, utf8('same'), { writerKeyId: laptop });
		const c = await update(cipher, utf8('same'));
		assert.notEqual(toHex(parseFrame(a).ciphertext), toHex(parseFrame(b).ciphertext));
		// Same writer twice: a fresh IV each time.
		assert.notEqual(toHex(parseFrame(a).iv), toHex(parseFrame(c).iv));
	});
});

describe('encrypted attachments', () => {
	const noteKey = generateContentKey();
	const chunkSize = 1024;
	const keys = (epoch) => (epoch === 0 ? noteKey : null);
	const encrypt = (data, extra = {}) => blob.encryptBlob({ noteKey, epoch: 0, binding: 'image-1', data, chunkSize, ...extra });
	const decrypt = (data, extra = {}) => blob.decryptBlob({ binding: 'image-1', data, noteKeyForEpoch: keys, ...extra });
	const sealedChunk = chunkSize + 16;

	it('round-trips at every awkward size', async () => {
		for (const size of [0, 1, chunkSize - 1, chunkSize, chunkSize + 1, 3 * chunkSize, 3 * chunkSize + 500]) {
			const data = randomBytes(size);
			const sealed = await encrypt(data);
			const chunks = Math.max(1, Math.ceil(size / chunkSize));
			assert.equal(sealed.length, blob.BLOB_HEADER_LENGTH + size + 16 * chunks, `size ${size}`);
			assert.equal(toHex(await decrypt(sealed)), toHex(data), `size ${size}`);
		}
	});

	it('notices a stream cut short, even exactly at a chunk boundary', async () => {
		const sealed = await encrypt(randomBytes(3 * chunkSize));
		const withoutLast = sealed.subarray(0, blob.BLOB_HEADER_LENGTH + 2 * sealedChunk);
		await assert.rejects(decrypt(withoutLast), DecryptionError);
		await assert.rejects(decrypt(sealed.subarray(0, sealed.length - 10)), DecryptionError);
		await assert.rejects(decrypt(sealed.subarray(0, blob.BLOB_HEADER_LENGTH)), CryptoFormatError);
	});

	it('notices chunks reordered or added', async () => {
		const sealed = await encrypt(randomBytes(3 * chunkSize));
		const header = sealed.subarray(0, blob.BLOB_HEADER_LENGTH);
		const chunk = (i) => sealed.subarray(blob.BLOB_HEADER_LENGTH + i * sealedChunk, blob.BLOB_HEADER_LENGTH + (i + 1) * sealedChunk);
		await assert.rejects(decrypt(concatBytes(header, chunk(1), chunk(0), chunk(2))), DecryptionError);
		await assert.rejects(decrypt(concatBytes(sealed, chunk(2))), DecryptionError);
	});

	it('only opens as the attachment and note it was made for', async () => {
		const sealed = await encrypt(randomBytes(2000));
		await assert.rejects(decrypt(sealed, { binding: 'image-2' }), DecryptionError);
		await assert.rejects(decrypt(sealed, { noteKeyForEpoch: () => generateContentKey() }), DecryptionError);
		await assert.rejects(decrypt(sealed, { noteKeyForEpoch: () => null }), DecryptionError);
		await assert.rejects(decrypt(flip(sealed, 20)), DecryptionError);
		await assert.rejects(decrypt(flip(sealed, 2)), CryptoFormatError);
		const tinyChunks = new Uint8Array(sealed);
		new DataView(tinyChunks.buffer).setUint32(8, 100);
		await assert.rejects(decrypt(tinyChunks), CryptoFormatError);
		const hugeChunks = new Uint8Array(sealed);
		new DataView(hugeChunks.buffer).setUint32(8, 1 << 30);
		await assert.rejects(decrypt(hugeChunks), CryptoFormatError);
	});

	it('streams, and refuses to be fed the wrong way', async () => {
		const encryptor = await blob.BlobEncryptor.create({ noteKey, epoch: 0, binding: 'doc-1', chunkSize });
		await assert.rejects(encryptor.encryptChunk(randomBytes(chunkSize - 1), false), CryptoFormatError);
		const first = await encryptor.encryptChunk(randomBytes(chunkSize), false);
		const last = await encryptor.encryptChunk(randomBytes(10), true);
		await assert.rejects(encryptor.encryptChunk(randomBytes(1), true), CryptoFormatError);

		const decryptor = await blob.BlobDecryptor.create({ header: encryptor.header, binding: 'doc-1', noteKeyForEpoch: keys });
		await decryptor.decryptChunk(first, false);
		assert.throws(() => decryptor.finish(), DecryptionError);
		assert.equal((await decryptor.decryptChunk(last, true)).length, 10);
		decryptor.finish();
		await assert.rejects(decryptor.decryptChunk(last, true), CryptoFormatError);
	});
});
