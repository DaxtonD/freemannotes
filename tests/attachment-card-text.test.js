'use strict';

// What gallery cards and the attachments sheet say about a picture (src/core/attachmentCardText.ts).
//
// The rule that matters: a name a camera, phone or app made up is never shown, and a name somebody
// typed always is. The second half matters more: hiding a real name is worse than showing
// "photo-1", so the list of names that must SURVIVE is as important as the list that must not.
//
// Run individually:  node --test tests/attachment-card-text.test.js

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const text = require('../src/core/attachmentCardText.ts');

describe('made-up picture names', () => {
	const madeUp = [
		'photo-1.jpg', 'photo-12.webp', 'photo-3-source', 'Photo 4.jpg',
		'IMG_2041.JPG', 'IMG-2041.jpeg', 'IMG_20261205_183022.jpg', 'IMG_20261205_183022_HDR.jpg', 'IMG_2041 (1).jpg', 'IMG_2041~2.jpg',
		'IMG-20261205-WA0003.jpg',
		'PXL_20261205_183022123.jpg', 'PXL_20261205_183022123.PORTRAIT.jpg', 'MVIMG_20261205_183022.jpg',
		'20261205_183022.jpg', '20261205_183022_HDR.jpg',
		'Screenshot_20261205-183022_Chrome.jpg', 'Screenshot 2026-12-05 183022.png', 'Screenshot 2026-12-05 at 6.30.22 PM.png',
		'DSC_0042.JPG', 'DSCN1234.jpg', '_MG_1234.jpg', 'DJI_0042.jpg', 'GOPR0012.jpg', 'P1010001.JPG',
		'FB_IMG_1701234567890.jpg', 'received_1234567890123456.jpeg', 'Snapchat-123456789.jpg',
		'signal-2026-12-05-183022_001.jpg', 'photo_2026-12-05_18-30-22.jpg', 'messenger_creation_ABC123.jpeg',
		'image.png', 'image (3).png', 'image0.jpg', 'unnamed.jpg', 'download.jpg', 'download (2).png', 'blob',
		'Pasted image 20261205183022.png',
		'3f2b8c1e-4d5a-4b6c-9e7f-0a1b2c3d4e5f.jpg', '1a2b3c4d5e6f7a8b9c0d.png', '1701234567890.jpg',
		'photo.jpg?w=800&h=600', 'garden%20bed.jpg',
		'', null, undefined, '   ',
	];
	for (const name of madeUp) {
		it(`hides ${JSON.stringify(name)}`, () => {
			assert.equal(text.isMadeUpImageName(name), true);
			assert.equal(text.realImageName(name), null);
		});
	}

	const typed = [
		['Rewards card.jpg', 'Rewards card'],
		['Front bed, before.jpg', 'Front bed, before'],
		['Screenshot of the bill.png', 'Screenshot of the bill'],
		['Mom & Dad.jpg', 'Mom & Dad'],
		['received 2 boxes.jpg', 'received 2 boxes'],
		['Receipt 12.jpg', 'Receipt 12'],
		['Photo booth.jpg', 'Photo booth'],
		['Image of the furnace label.jpg', 'Image of the furnace label'],
		['2026 taxes.png', '2026 taxes'],
		['garden.jpg', 'garden'],
		['Kitchen 20261205.jpg', 'Kitchen 20261205'],
		['What is this?.jpg', 'What is this?'],
		['P1 panel.jpg', 'P1 panel'],
		['Biscuit', 'Biscuit'],
	];
	for (const [name, shown] of typed) {
		it(`keeps ${JSON.stringify(name)}`, () => {
			assert.equal(text.isMadeUpImageName(name), false);
			assert.equal(text.realImageName(name), shown);
		});
	}
});

describe('card text for a picture', () => {
	const now = new Date(2026, 11, 22, 12, 0);
	const createdAt = new Date(2026, 11, 18, 16, 12).toISOString();

	it('a named picture: its name, and the date at the end of the details', () => {
		const card = text.describeImageForCard({ fileName: 'Rewards card.jpg', mimeType: 'image/jpeg', byteSize: 180 * 1024, createdAt }, now);
		assert.equal(card.title, 'Rewards card');
		assert.equal(card.named, true);
		assert.equal(card.details, `JPG · 180 KB · ${text.formatAddedDay(createdAt, now)}`);
	});

	it('an unnamed picture: titled by when it was added, so the details leave the date out', () => {
		const card = text.describeImageForCard({ fileName: 'photo-1.jpg', mimeType: 'image/webp', byteSize: 420 * 1024, createdAt }, now);
		assert.equal(card.named, false);
		assert.equal(card.title, text.formatAddedAt(createdAt, now));
		assert.match(card.title, /18/);
		assert.match(card.title, /12/); // the minutes
		assert.equal(card.details, 'WEBP · 420 KB');
	});

	it('the type comes from what the file is, not what it was called', () => {
		assert.equal(text.imageTypeLabel('IMG_1.jpg', 'image/webp'), 'WEBP');
		assert.equal(text.imageTypeLabel('scan.jpeg', ''), 'JPG');
		assert.equal(text.imageTypeLabel('x.heic', null), 'HEIC');
		assert.equal(text.imageTypeLabel('blob', ''), 'IMAGE');
	});

	it('dates only carry a year when it is not this year', () => {
		const thisYear = new Date(2026, 7, 2, 9, 3).toISOString();
		const lastYear = new Date(2025, 7, 2, 9, 3).toISOString();
		assert.doesNotMatch(text.formatAddedDay(thisYear, now), /2026/);
		assert.match(text.formatAddedDay(lastYear, now), /2025/);
		assert.doesNotMatch(text.formatAddedAt(thisYear, now), /2026/);
		assert.match(text.formatAddedAt(lastYear, now), /2025/);
		assert.equal(text.formatAddedDay('not a date', now), '');
		assert.equal(text.formatAddedAt(null, now), '');
	});

	it('a download is named for what the file actually is', () => {
		// Recompressed on the way in: the stored file says WebP, whatever the name says.
		assert.equal(text.imageDownloadName('IMG_1.jpg', '/uploads/users/u/images/abc.webp', 'image/webp'), 'IMG_1.webp');
		assert.equal(text.imageDownloadName('Rewards card.jpg', '/uploads/x/abc.JPG?v=2', 'image/jpeg'), 'Rewards card.jpg');
		// No extension on the address: the type decides.
		assert.equal(text.imageDownloadName('Front bed.png', '/api/images/123', 'image/png'), 'Front bed.png');
		// Added from a link: the query string goes.
		assert.equal(text.imageDownloadName('photo.jpg?w=800&h=600', '/uploads/x/abc.webp', 'image/webp'), 'photo.webp');
		assert.equal(text.imageDownloadName(null, '', ''), 'image');
	});

	it('sizes read the same everywhere', () => {
		assert.equal(text.formatAttachmentBytes(0), '0 KB');
		assert.equal(text.formatAttachmentBytes(200), '1 KB');
		assert.equal(text.formatAttachmentBytes(97 * 1024), '97 KB');
		assert.equal(text.formatAttachmentBytes(1.4 * 1024 * 1024), '1.4 MB');
	});
});
