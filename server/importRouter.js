'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Import / Export REST endpoints. This file is the front door: who's asking, and may they.
//
//   POST /api/import/prepare | batch | files-queued | undo
//   GET  /api/imports                                         server/workspaceImport.js
//
//   GET  /api/workspaces/:workspaceId/export/manifest
//   POST /api/export/notes                                    server/workspaceExport.js
//
// The client encodes Yjs doc states so y-prosemirror is never needed server-side.
// The outer handler function is SYNCHRONOUS so it correctly returns false when
// the URL doesn't match (a Promise<false> would be truthy and break the chain).
// ─────────────────────────────────────────────────────────────────────────────

const { EncryptedWorkspaceError, assertWorkspaceNotEncrypted, encryptedWorkspaceResponse } = require('./encryptedWorkspaces');
const { createImportRecords } = require('./importRecords');
const { readJsonBody: readCappedJsonBody, IMPORT_BATCH_MAX_BYTES } = require('./jsonBody');
const { createRoomWriter } = require('./roomWriter');
const { findLiveWorkspaceMembership } = require('./workspaceAccess');
const { MAX_NOTES_PER_REQUEST, buildExportManifest, buildExportNotes } = require('./workspaceExport');
const { ImportError, importBatch, listImports, markFilesQueued, prepareImport, readOwnImport, undoImport } = require('./workspaceImport');
const { canEditWorkspaceContent, normalizeWorkspaceRole } = require('./workspaceRoles');

function jsonResponse(res, statusCode, body) {
	res.statusCode = statusCode;
	res.setHeader('Content-Type', 'application/json');
	res.end(JSON.stringify(body));
}

// Capped (server/jsonBody.js): a body over the limit reads as nothing, like one that isn't JSON.
function readJsonBody(req) {
	return readCappedJsonBody(req, { maxBytes: IMPORT_BATCH_MAX_BYTES });
}

// ── Router factory (synchronous — returns true/false so the caller chain works) ──
function createImportRouter(prisma, persistence) {
	const records = createImportRecords(prisma);
	const writer = createRoomWriter({ prisma, persistence });

	async function requireEditor(userId, workspaceId) {
		const member = await findLiveWorkspaceMembership(prisma, userId, workspaceId, { role: true });
		if (!member || !canEditWorkspaceContent(normalizeWorkspaceRole(member.role, 'VIEWER'))) throw new ImportError(403, 'Forbidden');
		// The importer writes notes as plaintext on the server; importing into an encrypted workspace
		// is later work, done on the device (plan decision 8).
		await assertWorkspaceNotEncrypted(prisma, workspaceId, 'import notes into it');
	}

	/** The workspace an import belongs to, checked again each time: you can lose access half way. */
	async function requireImportEditor(userId, importId) {
		await requireEditor(userId, (await readOwnImport(records, importId, userId)).workspaceId);
	}

	const importSteps = {
		'/api/import/prepare': async (context) => {
			await requireEditor(context.userId, String(context.body.workspaceId ?? ''));
			return prepareImport(context);
		},
		'/api/import/batch': async (context) => {
			await requireImportEditor(context.userId, context.body.importId);
			return importBatch(context);
		},
		'/api/import/files-queued': (context) => markFilesQueued(context),
		'/api/import/undo': async (context) => {
			await requireImportEditor(context.userId, context.body.importId);
			return undoImport(context);
		},
	};

	async function exportManifest(userId, workspaceId) {
		const member = await findLiveWorkspaceMembership(prisma, userId, workspaceId, { role: true });
		if (!member) throw new ImportError(403, 'Forbidden');
		// It can't read the notes, so it would describe an empty workspace. The device exports its own copies.
		await assertWorkspaceNotEncrypted(prisma, workspaceId, 'export it (export it from the app instead)');
		return buildExportManifest({ prisma, persistence, userId, workspaceId });
	}

	async function exportNotes(session, body) {
		const docIds = Array.isArray(body.docIds) ? [...new Set(body.docIds.map(String))] : [];
		if (docIds.length === 0 || docIds.length > MAX_NOTES_PER_REQUEST) throw new ImportError(400, `docIds must list 1 to ${MAX_NOTES_PER_REQUEST} notes`);
		// Refuses encrypted notes itself, after checking each one's access (server/workspaceExport.js).
		return { notes: await buildExportNotes({ prisma, persistence, session, docIds }) };
	}

	/** What to do for this request, or null when it isn't one of ours. */
	function findHandler(method, pathname) {
		if (method === 'POST' && Object.hasOwn(importSteps, pathname)) {
			return (session, body) => importSteps[pathname]({ prisma, persistence, records, writer, userId: session.userId, body });
		}
		if (method === 'GET' && pathname === '/api/imports') return (session) => listImports({ records, userId: session.userId });
		if (method === 'POST' && pathname === '/api/export/notes') return exportNotes;
		const manifest = method === 'GET' ? pathname.match(/^\/api\/workspaces\/([^/]+)\/export\/manifest$/) : null;
		return manifest ? (session) => exportManifest(session.userId, manifest[1]) : null;
	}

	async function respond(req, res, handler) {
		try {
			if (!req.auth?.userId) throw new ImportError(401, 'Unauthorized');
			const body = req.method === 'POST' ? await readJsonBody(req) : {};
			if (!body || typeof body !== 'object') throw new ImportError(400, 'Invalid JSON');
			// Somebody's notes shouldn't sit in the service worker's cache, or any other.
			res.setHeader('Cache-Control', 'no-store');
			jsonResponse(res, 200, await handler(req.auth, body));
		} catch (error) {
			if (error instanceof EncryptedWorkspaceError) {
				if (!res.headersSent) jsonResponse(res, error.status, encryptedWorkspaceResponse(error));
				return;
			}
			if (!(error instanceof ImportError)) console.error(`[import-router] ${req.method} ${req.url} failed:`, error);
			if (!res.headersSent) jsonResponse(res, error instanceof ImportError ? error.status : 500, { error: error instanceof ImportError ? error.message : 'Internal server error' });
		}
	}

	return function handleImportRequest(req, res) {
		const handler = findHandler(req.method, new URL(req.url, 'http://localhost').pathname);
		if (!handler) return false;
		void respond(req, res, handler);
		return true;
	};
}

module.exports = { createImportRouter };
