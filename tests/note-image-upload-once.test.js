'use strict';

// A photo is saved once, however many times it's sent, and the spinner learns when its text is read.
//
// His report (2026-12-01): adding a photo flickered one tile, two, one, sometimes left two, and the
// "Reading text…" spinner never cleared without a reload. Three causes, all here:
// - the app told its queued copy from the uploaded one by name and size, and the server re-encodes
//   every photo, so they never matched (the flicker);
// - nothing stopped the same photo being saved twice: a double tap, two copies of the app, or the
//   answer lost on a weak signal so the app sent it again (the duplicates);
// - the server read the photo's text, saved it, and told nobody (the spinner).

process.env.OCR_DISABLED = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sharp = require('sharp');
const { saveUploadedImage, readClientUploadId } = require('../server/noteMediaRouter');
const { onNoteImageOcrFinished, queueNoteImageOcr } = require('../server/ocr');
const { bundleClient } = require('../scripts/testing/bundleClient.cjs');

const { filterQueuedUploadsNotYetRemote } = bundleClient(`
	export { filterQueuedUploadsNotYetRemote } from './src/core/queuedImageUploads';
`);

const ACCESS = { docId: 'ws-1:note-1', sourceWorkspaceId: 'ws-1', sourceNoteId: 'note-1' };
const UPLOAD_ID = 'note-image:1735100000000:abc123de';

/** A noteImage table that keeps the real unique rule: one photo per upload id per person per note. */
function makePrisma() {
	const rows = [];
	const matches = (row, where) => Object.entries(where).every(([key, value]) => row[key] === value);
	return {
		rows,
		noteImage: {
			findFirst: async ({ where }) => rows.find((row) => matches(row, where)) ?? null,
			findUnique: async ({ where }) => rows.find((row) => row.id === where.id) ?? null,
			create: async ({ data }) => {
				if (data.clientUploadId && rows.some((row) => row.docId === data.docId
					&& row.uploadedByUserId === data.uploadedByUserId
					&& row.clientUploadId === data.clientUploadId)) {
					const error = new Error('Unique constraint failed on the fields: (doc_id, uploaded_by_user_id, client_upload_id)');
					error.code = 'P2002';
					throw error;
				}
				const now = new Date();
				const row = { id: crypto.randomUUID(), createdAt: now, updatedAt: now, deletedAt: null, ocrStatus: 'PENDING', assetStatus: 'READY', ...data };
				rows.push(row);
				return row;
			},
			update: async ({ where, data }) => {
				const row = rows.find((candidate) => candidate.id === where.id);
				Object.assign(row, data, { updatedAt: new Date() });
				return { ...row };
			},
		},
	};
}

let photo;
let uploadDir;
test.before(async () => {
	photo = await sharp({ create: { width: 16, height: 12, channels: 3, background: '#c33' } }).png().toBuffer();
	uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fn-image-once-'));
});
test.after(() => {
	onNoteImageOcrFinished(null);
	fs.rmSync(uploadDir, { recursive: true, force: true });
});

const send = (prisma, overrides = {}) => saveUploadedImage({
	prisma,
	uploadDir,
	access: ACCESS,
	userId: 'user-a',
	sourceBuffer: photo,
	mimeType: 'image/png',
	fileName: 'Receipt.png',
	clientUploadId: UPLOAD_ID,
	...overrides,
});

test('the upload id the app makes is accepted, and junk is treated as no id', () => {
	assert.equal(readClientUploadId(UPLOAD_ID), UPLOAD_ID);
	assert.equal(readClientUploadId(`  ${UPLOAD_ID} `), UPLOAD_ID);
	assert.equal(readClientUploadId(''), null);
	assert.equal(readClientUploadId('short'), null);
	assert.equal(readClientUploadId('note-image:1:<script>'), null);
	assert.equal(readClientUploadId('x'.repeat(121)), null);
});

test('the same photo sent again gets back the one already saved', async () => {
	const prisma = makePrisma();
	const first = await send(prisma);
	const again = await send(prisma);
	assert.equal(first.created, true);
	assert.equal(again.created, false, 'a repeat makes nothing new');
	assert.equal(again.image.id, first.image.id);
	assert.equal(prisma.rows.length, 1);
	assert.equal(prisma.rows[0].clientUploadId, UPLOAD_ID);
});

test('two copies racing each other still make one photo', async () => {
	const prisma = makePrisma();
	const [one, two] = await Promise.all([send(prisma), send(prisma)]);
	assert.equal(prisma.rows.length, 1);
	assert.equal(one.image.id, two.image.id);
	assert.deepEqual([one.created, two.created].sort(), [false, true]);
});

test('a photo deleted since it was saved is not brought back by a late resend', async () => {
	const prisma = makePrisma();
	const first = await send(prisma);
	prisma.rows[0].deletedAt = new Date();
	const late = await send(prisma);
	assert.equal(late.image, null);
	assert.equal(late.created, false);
	assert.equal(prisma.rows.length, 1);
	assert.equal(prisma.rows[0].id, first.image.id);
});

test('somebody else sending the same id gets a photo of their own, never yours', async () => {
	const prisma = makePrisma();
	const mine = await send(prisma);
	const theirs = await send(prisma, { userId: 'user-b' });
	assert.equal(theirs.created, true);
	assert.notEqual(theirs.image.id, mine.image.id);
	assert.equal(prisma.rows.length, 2);
});

test('without an id (an older app) every send is saved, as before', async () => {
	const prisma = makePrisma();
	await send(prisma, { clientUploadId: null });
	await send(prisma, { clientUploadId: null });
	assert.equal(prisma.rows.length, 2);
});

test('a photo whose text has been read is announced, after the result is saved', async () => {
	const prisma = makePrisma();
	const row = { id: crypto.randomUUID(), docId: 'ws-2:moved-note', sourceWorkspaceId: 'ws-2', originalPath: 'users/u/notes/x/original.webp', deletedAt: null, ocrStatus: 'PENDING' };
	prisma.rows.push(row);
	const heard = await new Promise((resolve) => {
		onNoteImageOcrFinished((image) => resolve({ image, statusWhenHeard: row.ocrStatus }));
		queueNoteImageOcr(prisma, row.id);
	});
	onNoteImageOcrFinished(null);
	assert.deepEqual(heard.image, { id: row.id, docId: 'ws-2:moved-note', sourceWorkspaceId: 'ws-2' });
	assert.equal(heard.statusWhenHeard, 'COMPLETE', 'announced only once the new status is saved');
});

test('the app hides its queued copy once the server has that photo, by id', () => {
	const queued = [
		{ id: 'note-image:1:aaaa1111', remoteImageId: null, fileName: 'Receipt.png', byteSize: 4_000_000 },
		{ id: 'note-image:2:bbbb2222', remoteImageId: null, fileName: 'Other.png', byteSize: 120_000 },
	];
	const remote = [
		// The server's copy of the first: re-encoded, so a different size, but it carries the queue id.
		{ id: 'img-1', clientUploadId: 'note-image:1:aaaa1111', fileName: 'Receipt.png', byteSize: 310_000 },
		// A different photo that happens to share the second one's name and size: not the same photo.
		{ id: 'img-9', clientUploadId: null, fileName: 'Other.png', byteSize: 120_000 },
	];
	assert.deepEqual(filterQueuedUploadsNotYetRemote(queued, remote).map((row) => row.id), ['note-image:2:bbbb2222']);
});

test('a queued row that already knows its server photo is hidden too', () => {
	const queued = [{ id: 'note-image:3:cccc3333', remoteImageId: 'img-3' }];
	assert.deepEqual(filterQueuedUploadsNotYetRemote(queued, [{ id: 'img-3' }]), []);
	assert.equal(filterQueuedUploadsNotYetRemote(queued, []).length, 1);
});
