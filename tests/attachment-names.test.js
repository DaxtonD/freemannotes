'use strict';

// Renaming attached images and documents: the naming rules, on both sides.
//
// The client (src/core/attachmentNames.ts) shows a rename before the server has it; the server
// (server/attachmentNames.js) is what's stored. If the two ever disagree, a name flips to
// something else the moment the server answers, so every rule here is checked against both.
//
// Run individually:  node --test tests/attachment-names.test.js

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const client = require('../src/core/attachmentNames.ts');
const server = require('../server/attachmentNames.js');

describe('attachment names, client and server alike', () => {
	for (const [side, names] of [['client', client], ['server', server]]) {
		it(`${side}: finds the extension a rename must keep`, () => {
			assert.equal(names.attachmentNameExtension('Report.final.pdf'), '.pdf');
			assert.equal(names.attachmentNameExtension('Image 1.JPG'), '.JPG');
			assert.equal(names.attachmentNameExtension('Image 1'), '');
			// A full stop in ordinary words isn't an extension.
			assert.equal(names.attachmentNameExtension('Mr. Smith notes'), '');
			assert.equal(names.attachmentNameExtension(null), '');
		});

		it(`${side}: cleans what was typed the same way`, () => {
			assert.equal(names.cleanAttachmentBaseName('  Tax   return  '), 'Tax return');
			// Typing the extension doesn't double it.
			assert.equal(names.cleanAttachmentBaseName('Tax return.pdf', '.pdf'), 'Tax return');
			assert.equal(names.cleanAttachmentBaseName('Tax return.PDF', '.pdf'), 'Tax return');
			// It becomes a download's file name: no folders, no control characters.
			assert.equal(names.cleanAttachmentBaseName('2026/12 receipts\\scan'), '2026-12 receipts-scan');
			assert.equal(names.cleanAttachmentBaseName('bell\u0007 tab\there'), 'bell tab here');
			assert.equal(names.cleanAttachmentBaseName('   '), '');
			assert.equal(names.cleanAttachmentBaseName('x'.repeat(400)).length, names.MAX_ATTACHMENT_NAME_LENGTH);
		});
	}

	it('client and server agree on a spread of awkward input', () => {
		const inputs = ['', ' a ', 'a.pdf', 'a.pdf.pdf', 'Photo 3', 'é ü 日本', 'tab\tand\nnewline', '../../etc/passwd', 'x'.repeat(130) + ' end'];
		for (const input of inputs) {
			for (const extension of ['', '.pdf', '.jpg']) {
				assert.equal(client.cleanAttachmentBaseName(input, extension), server.cleanAttachmentBaseName(input, extension), JSON.stringify([input, extension]));
			}
		}
	});
});

describe('client-only helpers', () => {
	it('splits and rejoins a name around its extension', () => {
		assert.equal(client.attachmentBaseName('Scan 2.pdf'), 'Scan 2');
		assert.equal(client.attachmentBaseName('Scan 2'), 'Scan 2');
		assert.equal(client.withAttachmentExtension('Tax return', 'IMG_2041.pdf'), 'Tax return.pdf');
		assert.equal(client.withAttachmentExtension('Tax return', 'no extension'), 'Tax return');
	});

	it('compares image names the way the upload dialog does: case, extension and spacing ignored', () => {
		assert.equal(client.normalizeAttachmentName('Image  1.JPG'), client.normalizeAttachmentName('image 1'));
		assert.notEqual(client.normalizeAttachmentName('Image 1'), client.normalizeAttachmentName('Image 2'));
	});

	it('holds pending names until they are cleared', () => {
		client.clearPendingAttachmentNames();
		assert.equal(client.hasPendingAttachmentNames(), false);
		client.setPendingAttachmentName('document', 'd1', '');
		client.setPendingAttachmentName('image', 'i1', 'Front door');
		assert.equal(client.getPendingAttachmentName('document', 'd1'), '');
		assert.equal(client.getPendingAttachmentName('image', 'i1'), 'Front door');
		// Same id, other kind: a different attachment.
		assert.equal(client.getPendingAttachmentName('document', 'i1'), undefined);
		client.setPendingAttachmentName('image', 'i1', null);
		assert.equal(client.getPendingAttachmentName('image', 'i1'), undefined);
		client.clearPendingAttachmentNames();
		assert.equal(client.hasPendingAttachmentNames(), false);
	});
});

describe('server-only helpers', () => {
	it('gives a renamed image its own extension, or one from its type', () => {
		assert.equal(server.imageNameExtension('Image 1.jpg', 'image/jpeg'), '.jpg');
		assert.equal(server.imageNameExtension('Image 1', 'image/png'), '.png');
		assert.equal(server.imageNameExtension(null, 'image/heic'), '');
	});

	it('only looks up real uuids, so a stray path is a 404 and not a 500', () => {
		assert.equal(server.looksLikeUuid('0a47dc6b-98c2-4de3-af9f-7dee34fe1fe6'), true);
		assert.equal(server.looksLikeUuid('import-url'), false);
		assert.equal(server.looksLikeUuid('manifest'), false);
	});
});
