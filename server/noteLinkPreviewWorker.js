'use strict';

// Reads one fetched page into a link preview, off the main thread. See READ_TIMEOUT_MS in
// noteLinkPreview.js for why: a page built to be slow to read can only hold up this worker, which
// gets stopped, and never the server.

const { parentPort, workerData } = require('node:worker_threads');
const { readPreviewFromHtml } = require('./noteLinkPreview');

readPreviewFromHtml(workerData).then(
	(result) => parentPort.postMessage({ ok: true, result }),
	(error) => parentPort.postMessage({ ok: false, error: error && error.message ? error.message : String(error) }),
);
