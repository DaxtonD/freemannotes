'use strict';

/**
 * Read a request's JSON body, or null when it isn't JSON or is bigger than `maxBytes`.
 *
 * For routes anybody can call. The rest of a body that's too big is thrown away as it arrives, so it
 * never takes up memory.
 */
function readJsonBody(req, { maxBytes }) {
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

module.exports = { readJsonBody };
