'use strict';

// An upload is checked before it's kept. The receiver asks whether this person may add to this note
// as soon as the note's id arrives, and each file waits for the answer: a refused one is read to the
// end (answering early breaks the connection and the device resends it all) but never written down.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const { receiveDocumentUpload } = require('../server/noteMediaRouter');

const BOUNDARY = 'freemannotes-test-boundary';

/** A multipart request with these parts, in this order. */
function upload(parts) {
	const pieces = [];
	for (const part of parts) {
		if (part.file) {
			pieces.push(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="${part.file}"\r\nContent-Type: application/pdf\r\n\r\n`);
			pieces.push(part.body);
			pieces.push('\r\n');
		} else {
			pieces.push(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="${part.field}"\r\n\r\n${part.value}\r\n`);
		}
	}
	pieces.push(`--${BOUNDARY}--\r\n`);
	const req = Readable.from(pieces.map((piece) => Buffer.from(piece)));
	req.headers = { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` };
	req.complete = true;
	return req;
}

const pdf = '%PDF-1.4\n' + 'x'.repeat(200_000);
const incoming = (dir) => {
	try { return fs.readdirSync(path.join(dir, '.incoming')); } catch { return []; }
};

test('a refused upload is read to the end and nothing of it is written', async () => {
	const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fn-upload-'));
	let asked = null;
	const result = await receiveDocumentUpload(upload([{ field: 'docId', value: 'ws:note' }, { file: 'plan.pdf', body: pdf }]), {
		uploadDir,
		admit: (fields) => { asked = fields.get('docId'); return Promise.resolve({ error: { status: 403, body: { error: 'Forbidden' } } }); },
	});
	assert.equal(asked, 'ws:note', 'asked about the note named in the upload');
	assert.deepEqual(result.files, []);
	assert.deepEqual(incoming(uploadDir), []);
	fs.rmSync(uploadDir, { recursive: true, force: true });
});

test('an allowed upload is written as before', async () => {
	const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fn-upload-'));
	const result = await receiveDocumentUpload(upload([{ field: 'docId', value: 'ws:note' }, { file: 'plan.pdf', body: pdf }]), {
		uploadDir,
		admit: () => Promise.resolve({ access: {} }),
	});
	assert.equal(result.files.length, 1);
	assert.equal(fs.statSync(result.files[0].tempPath).size, Buffer.byteLength(pdf));
	await result.cleanup();
	fs.rmSync(uploadDir, { recursive: true, force: true });
});

test('the check is answered before the file is written, however long it takes', async () => {
	const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fn-upload-'));
	let say;
	const verdict = new Promise((resolve) => { say = resolve; });
	const receiving = receiveDocumentUpload(upload([{ field: 'docId', value: 'ws:note' }, { file: 'plan.pdf', body: pdf }]), { uploadDir, admit: () => verdict });
	await new Promise((resolve) => setTimeout(resolve, 50));
	assert.deepEqual(incoming(uploadDir), [], 'nothing on disk while the answer is pending');
	say({ error: { status: 403 } });
	assert.deepEqual((await receiving).files, []);
	fs.rmSync(uploadDir, { recursive: true, force: true });
});

test('a file sent before the note\'s id is refused rather than kept', async () => {
	const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fn-upload-'));
	const result = await receiveDocumentUpload(upload([{ file: 'plan.pdf', body: pdf }, { field: 'docId', value: 'ws:note' }]), {
		uploadDir,
		admit: (fields) => (fields.get('docId') ? Promise.resolve({ access: {} }) : null),
	});
	assert.deepEqual(result.files, []);
	assert.match(result.error, /docId must come before/);
	fs.rmSync(uploadDir, { recursive: true, force: true });
});
