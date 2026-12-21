'use strict';

const Busboy = require('busboy');

// Share to Freeman Notes, when the service worker didn't catch it.
//
// The share normally never gets here: the service worker answers POST /share-target on the device
// (src/sw.js, receiveShare). But the phone fetches the new manifest, which is what puts us in the
// share sheet, before it switches to the new service worker, which waits until you accept the
// update. In that gap, and on any device whose service worker is missing or old, the share comes
// straight to the server, and it used to get the method guard's bare "Method Not Allowed". (His
// first try, 2026-12-20.)
//
// So: read the text fields, skip the files, and send the browser on to the app with the text in the
// address. The app (src/core/sharedInbox.ts, readInlineShare) makes the note from that and says how
// many files didn't come along. Files can't ride in an address, and keeping them here would mean
// uploads from a request that may not even carry a session; once the service worker has updated,
// files go the proper way.

const SHARE_TARGET_PATH = '/share-target';
/** Enough for any page title, link or note-sized text; the address has to hold all of it. */
const MAX_FIELD_CHARS = { title: 300, text: 6000, url: 2000 };

function redirect(res, location) {
	res.writeHead(303, { Location: location, 'Cache-Control': 'no-store' });
	res.end();
}

/** Handles POST /share-target. Returns true when it took the request. */
function shareTargetFallback(req, res) {
	const pathname = String(req.url || '').split('?')[0];
	if (pathname !== SHARE_TARGET_PATH || req.method !== 'POST') return false;

	let bb;
	try {
		bb = Busboy({ headers: req.headers, limits: { fields: 10, fieldSize: 64 * 1024, files: 50, fileSize: 1 } });
	} catch {
		// Not multipart at all: nothing to read.
		redirect(res, '/?share=failed');
		return true;
	}
	const fields = { title: '', text: '', url: '' };
	let files = 0;
	bb.on('field', (name, value) => {
		if (Object.prototype.hasOwnProperty.call(fields, name)) fields[name] = String(value || '').slice(0, MAX_FIELD_CHARS[name]);
	});
	bb.on('file', (_name, stream) => {
		files += 1;
		// fileSize 1 means busboy stops reading it at once; resume() throws away the rest.
		stream.resume();
	});
	bb.on('error', () => {
		if (!res.headersSent) redirect(res, '/?share=failed');
	});
	bb.on('close', () => {
		if (res.headersSent) return;
		const params = new URLSearchParams({ share: 'inline' });
		if (fields.title) params.set('shareTitle', fields.title);
		if (fields.text) params.set('shareText', fields.text);
		if (fields.url) params.set('shareUrl', fields.url);
		if (files > 0) params.set('shareFiles', String(files));
		redirect(res, `/?${params.toString()}`);
	});
	req.pipe(bb);
	return true;
}

module.exports = { shareTargetFallback, SHARE_TARGET_PATH };
