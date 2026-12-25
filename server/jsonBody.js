'use strict';

// Every JSON body the server reads goes through here, with a size limit. Without one, anybody could
// send a body as big as the proxy in front lets through (Cloudflare: 100 MB) and the server would
// hold all of it in memory before looking. Over the limit, or not JSON at all, reads as null, and
// the routes already answer null with a 400.

// Enough for the biggest ordinary body, a preferences map covering thousands of notes, many times over.
const JSON_BODY_MAX_BYTES = 4 * 1024 * 1024;
// An import batch carries 25 whole notes (src/core/import/importApi.ts NOTES_PER_BATCH), and an
// imported note can be long.
const IMPORT_BATCH_MAX_BYTES = 64 * 1024 * 1024;

function readJsonBody(req, { maxBytes = JSON_BODY_MAX_BYTES } = {}) {
	return new Promise((resolve) => {
		let chunks = [];
		let size = 0;
		req.on('data', (chunk) => {
			size += chunk.length;
			if (size <= maxBytes) {
				chunks.push(chunk);
				return;
			}
			chunks = [];
			resolve(null);
		});
		req.on('end', () => {
			try {
				resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8')));
			} catch {
				resolve(null);
			}
		});
		req.on('error', () => resolve(null));
	});
}

module.exports = { IMPORT_BATCH_MAX_BYTES, JSON_BODY_MAX_BYTES, readJsonBody };
