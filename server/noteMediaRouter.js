'use strict';

const Y = require('yjs');
const { readJsonBody: readCappedJsonBody, JSON_BODY_MAX_BYTES } = require('./jsonBody');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const Busboy = require('busboy');
const sharp = require('sharp');
const heicConvert = require('heic-convert');
const { enforceSameOrigin } = require('./auth');
const {
	createDocumentPreviewBuffers,
	getNormalizedDocumentExtension,
	isSupportedNoteDocument,
	sanitizeBaseName,
} = require('./noteDocumentPreview');
const { extractDocumentTextInWorker } = require('./documentTextExtraction');
const { buildLinkSeed, isLikelyBadPreviewImageUrl, resolveNoteLinkPreview } = require('./noteLinkPreview');
const { fetchUserUrl } = require('./outboundFetch');

/** Whether push is what this server delivers to each platform (pushService.getNotificationPolicy). */
function readPushPlatforms() {
	try {
		// Here rather than at the top: pushService sets itself up when first required, and server.js
		// already has by the time anyone asks for the config.
		const { getNotificationPolicy } = require('./pushService');
		const works = (platform) => {
			const policy = getNotificationPolicy(platform);
			return policy.effectiveMode === 'push' && policy.canRegisterPush === true;
		};
		return { WEB: works('WEB'), ANDROID: works('ANDROID'), IOS: works('IOS') };
	} catch {
		return { WEB: false, ANDROID: false, IOS: false };
	}
}
const { isEncryptedCreationEnabled } = require('./encryptionSwitch');
const { resolveDocAccess, resolveDocRoomId } = require('./noteShareRouter');
const { isRoomEncrypted } = require('./encryptedWorkspaces');
const { listForManyDocs, readListManyDocIds } = require('./attachmentListMany');
const { listManifestDocuments } = require('./noteDocumentManifest');
const { createGotenbergConverter, describeConverterHealth, isConvertibleDocumentExtension } = require('./documentConverter');
const { createNoteRecipientResolver } = require('./noteRecipients');
const { createDocumentConversionQueue } = require('./documentConversionQueue');
const { canOcrDocumentExtension, createDocumentOcrQueue } = require('./documentOcrQueue');
const { createDocumentThumbnailQueue } = require('./documentThumbnails');
const { listVersionsWithMarkup } = require('./markupRooms');
const { MAX_AUTOMATIC_VERSIONS, describeVersionDeletion, isSameStoredFile, liveVersionsNewestFirst, planVersionRetention } = require('./noteDocumentVersions');
const { buildSearchSnippet, decodeDocumentState, normalizeText } = require('./noteSnapshot');
const { buildSearchAttachmentMatches } = require('./searchAttachmentMatches');
const { queueNoteImageOcr, onNoteImageOcrFinished } = require('./ocr');
const { normalizeMoveDebugTraceId, recordMoveDebugTrace } = require('./moveDebugTrace');
const { attachmentNameExtension, cleanAttachmentBaseName, imageNameExtension, looksLikeUuid } = require('./attachmentNames');

const MAX_FILES_PER_UPLOAD = 12;
// Tracks docIds currently undergoing background URL hydration.
// Prevents concurrent hydrations for the same doc when multiple POST requests
// arrive in rapid succession during reconnect (which would rate-limit the URLs).
const activeHydrations = new Set();
const MAX_SOURCE_FILE_BYTES = 32 * 1024 * 1024;
// Largest document a user can upload (DOCUMENT_UPLOAD_MAX_MB, default 100). Print sets blow past
// 40 MB all the time. The file sits in memory while it saves, so this is also roughly how much RAM
// one upload can take. Clamped so a typo can't switch uploads off or ask for 50 GB.
const DOCUMENT_UPLOAD_MAX_MB = Math.round(clampNumber(process.env.DOCUMENT_UPLOAD_MAX_MB, 1, 2048, 100));
const MAX_DOCUMENT_FILE_BYTES = DOCUMENT_UPLOAD_MAX_MB * 1024 * 1024;
// Document uploads stream in here, then move into their version folder once they've fully arrived.
// It's inside the uploads folder so that move is a rename on the same disk, and /uploads/ never
// serves it (uploadAccess.js only knows avatars and users/… paths).
const INCOMING_DIR_NAME = '.incoming';
// A server stopped mid-upload leaves its half-written file behind; anything this old gets swept.
const STALE_INCOMING_MS = 24 * 60 * 60 * 1000;

async function moveFile(from, to) {
	try {
		await fs.promises.rename(from, to);
	} catch (error) {
		// Different disks (say, a subfolder mounted separately): copy, then remove the original.
		if (!error || error.code !== 'EXDEV') throw error;
		await fs.promises.copyFile(from, to);
		await fs.promises.rm(from, { force: true });
	}
}

async function sweepStaleIncomingUploads(incomingDir) {
	let names;
	try {
		names = await fs.promises.readdir(incomingDir);
	} catch {
		return;
	}
	const cutoff = Date.now() - STALE_INCOMING_MS;
	for (const name of names) {
		const filePath = path.join(incomingDir, name);
		try {
			const stat = await fs.promises.stat(filePath);
			if (stat.isFile() && stat.mtimeMs < cutoff) await fs.promises.rm(filePath, { force: true });
		} catch {
			// Already gone (another sweep, or the upload finished and moved it).
		}
	}
}
const MAX_COMPRESSED_FILE_BYTES = 5 * 1024 * 1024;
const MAX_IMPORT_URL_BYTES = 32 * 1024 * 1024;
const THUMB_SIZE_PX = 360;
const LEGACY_PERSONAL_NAME_RE = /^Personal \([0-9a-f-]{36}\)$/i;
const LEGACY_SHARED_WITH_ME_NAME_RE = /^Shared With Me \([0-9a-f-]{36}\)$/i;
const COLLECTIONS_REGISTRY_DOC_ID = '__collections_registry__';
const LABELS_REGISTRY_DOC_ID = '__labels_registry__';

// Client-side upload/capture compression ceiling — clients fetch this via
// GET /api/config rather than hardcoding it, so a self-hosted instance's
// admin can trade image quality against storage/bandwidth for their user
// count via env vars alone (no DB row, no admin UI — see IMAGE_CAPTURE_* in
// third-party/freemannotes.xml / docker-compose.yml / .env.example for the
// sizing guidance).
// Clamped defensively so a malformed env value can't produce a 0px canvas or
// a fully-degenerate JPEG quality.
function clampNumber(value, min, max, fallback) {
	const num = Number(value);
	if (!Number.isFinite(num)) return fallback;
	return Math.min(max, Math.max(min, num));
}
const IMAGE_CAPTURE_MAX_DIMENSION_PX = clampNumber(process.env.IMAGE_CAPTURE_MAX_DIMENSION_PX, 320, 6000, 2560);
const IMAGE_CAPTURE_JPEG_QUALITY = clampNumber(process.env.IMAGE_CAPTURE_JPEG_QUALITY, 0.1, 1, 0.82);

function jsonResponse(res, status, body) {
	const json = JSON.stringify(body);
	res.writeHead(status, {
		'Content-Type': 'application/json; charset=utf-8',
		'Cache-Control': 'no-store',
	});
	res.end(json);
}


// Capped (server/jsonBody.js): a body over the limit reads as nothing, like one that isn't JSON.
function readJsonBody(req) {
	return readCappedJsonBody(req, { maxBytes: JSON_BODY_MAX_BYTES });
}

function toPublicUploadPath(relativePath) {
	return `/uploads/${String(relativePath || '').replace(/\\/g, '/')}`;
}

function requireAuth(req, res) {
	if (!req.auth || !req.auth.userId) {
		jsonResponse(res, 401, { error: 'Not authenticated' });
		return null;
	}
	return req.auth;
}

function normalizeWorkspaceLabel(workspace) {
	if (!workspace || typeof workspace !== 'object') return 'Workspace';
	if (workspace.systemKind === 'SHARED_WITH_ME') return 'Shared With Me';
	const rawName = typeof workspace.name === 'string' ? workspace.name.trim() : '';
	if (!rawName) return 'Workspace';
	if (workspace.ownerUserId && LEGACY_PERSONAL_NAME_RE.test(rawName)) return 'Personal';
	if (LEGACY_SHARED_WITH_ME_NAME_RE.test(rawName)) return 'Shared With Me';
	return rawName;
}

function formatCollaboratorLabel(user) {
	if (!user || typeof user !== 'object') return '';
	const name = typeof user.name === 'string' ? user.name.trim() : '';
	const email = typeof user.email === 'string' ? user.email.trim() : '';
	if (name && email && name.toLowerCase() !== email.toLowerCase()) return `${name} <${email}>`;
	return name || email;
}

/**
 * A registry's rows, or null when its stored state is empty or unreadable. Empty is normal for an
 * encrypted workspace (its registries live in the relay, where this can't read them), and these only
 * name things in search results, so "no names" is the right answer either way.
 */
function readRegistryRows(state, arrayName) {
	if (!state || state.length === 0) return null;
	const doc = new Y.Doc();
	try {
		Y.applyUpdate(doc, new Uint8Array(state));
		// Plain objects, read before the doc goes.
		return doc.getArray(arrayName).toJSON();
	} catch {
		return null;
	} finally {
		doc.destroy();
	}
}

function decodeCollectionRegistryState(state) {
	const rows = readRegistryRows(state, 'collections');
	if (!rows) return new Map();
	const collections = rows.map((row) => ({
		id: typeof row?.id === 'string' ? row.id.trim() : '',
		name: typeof row?.name === 'string' ? row.name.trim() : '',
		parentId: typeof row?.parentId === 'string' ? row.parentId.trim() || null : null,
	})).filter((row) => row.id && row.name);
	const byId = new Map(collections.map((collection) => [collection.id, collection]));
	const cache = new Map();
	const visit = (collectionId, seen = new Set()) => {
		if (cache.has(collectionId)) return cache.get(collectionId);
		const collection = byId.get(collectionId);
		if (!collection) return '';
		if (seen.has(collectionId)) return collection.name;
		const nextSeen = new Set(seen);
		nextSeen.add(collectionId);
		const parentPath = collection.parentId ? visit(collection.parentId, nextSeen) : '';
		const pathLabel = parentPath ? `${parentPath} / ${collection.name}` : collection.name;
		cache.set(collectionId, pathLabel);
		return pathLabel;
	};
	for (const collection of collections) {
		visit(collection.id);
	}
	return cache;
}

function decodeLabelRegistryState(state) {
	const rows = readRegistryRows(state, 'labels');
	const labels = new Map();
	if (!rows) return labels;
	for (const row of rows) {
		const id = typeof row?.id === 'string' ? row.id.trim() : '';
		const name = typeof row?.name === 'string' ? row.name.trim() : '';
		if (!id || !name) continue;
		labels.set(id, name);
	}
	return labels;
}

/**
 * Who may read or change a note's photos, documents and link previews. Every route that writes
 * (upload, import from a URL, a new version, link previews, rename, delete) asks with requireEdit,
 * and those are refused for a note in an encrypted workspace: the server would hold a readable copy
 * of a photo, run text recognition on it, convert a document, fetch a link, all things an encrypted
 * workspace promises it never sees (attack review 2026-12-27; encrypted attachments are phase 7).
 * Asked only after the access check, so who may not open the note learns nothing about it.
 */
async function ensureMediaAccess(prisma, session, rawDocId, { requireEdit = false, debugTraceId = null, debugContext = 'note-media', resolve = resolveDocAccess } = {}) {
	const access = await resolve(prisma, session, rawDocId, {
		debugTraceId,
		context: debugContext,
	});
	if (!access) return { error: { status: 403, body: { error: 'Forbidden' } }, access: null };
	if (requireEdit && access.accessRole !== 'EDITOR' && access.canManage !== true) {
		return { error: { status: 403, body: { error: 'Forbidden' } }, access: null };
	}
	if (requireEdit && (await isRoomEncrypted(prisma, access.docId || rawDocId))) {
		return {
			error: { status: 409, body: { error: "This note is in an end-to-end encrypted workspace, so photos, documents and link previews can't be added to it yet.", code: 'WORKSPACE_ENCRYPTED' } },
			access: null,
		};
	}
	return { error: null, access };
}

/**
 * Tell the right people that a note's media changed - images, documents, link previews, OCR.
 *
 * `recipients` is optional only in the signature. Without a `userIds` list the broadcaster applies
 * NO filter and sends the event to every connected client on the server, carrying
 * `workspaceId:noteId` for a note most of them cannot open. That is what this did, on all thirteen
 * call sites, for every upload and every OCR progress tick.
 *
 * Publishing nothing is the correct response to a failed lookup. Silence costs somebody a refresh;
 * the alternative costs everybody a note id.
 */
async function publishNoteMediaMetadataChange(
	onWorkspaceMetadataChanged,
	access,
	reason,
	recipients = null,
	actorUserId = null
) {
	if (typeof onWorkspaceMetadataChanged !== 'function' || !access) return;
	try {
		const userIds = recipients
			? await recipients.resolveRecipients({
				workspaceId: access.sourceWorkspaceId,
				docId: access.docId,
			})
			: null;
		if (!userIds) return;
		// Media mutations do not change the Yjs document body, so we publish a small
		// metadata event to nudge other sessions to refresh note-media state directly.
		await onWorkspaceMetadataChanged({
			reason,
			workspaceId: access.sourceWorkspaceId,
			docId: access.docId,
			userIds,
			/**
			 * Present only when a PERSON did this, and that is what the client keys off to mark
			 * the card as changed.
			 *
			 * OCR completing, a preview being generated, an office file being converted: nobody
			 * did those, and they can land minutes after the upload. Attributing them would put
			 * "Meshuga changed this note" on a card because a queue drained.
			 *
			 * Carrying the distinction here rather than in a list of reason strings on the client
			 * means a background event added later is silent by default, and a new user action is
			 * attributed by passing the session. Both defaults fail the right way.
			 */
			changedUserId: typeof actorUserId === 'string' && actorUserId ? actorUserId : null,
		});
	} catch (error) {
		console.warn('[note-media] metadata event publish failed:', error && error.message ? error.message : String(error));
	}
}

async function compressImage(buffer) {
	const resizeTargets = [2560, 2200, 1920, 1600];
	const qualities = [82, 76, 68, 60, 52];

	for (const edge of resizeTargets) {
		for (const quality of qualities) {
			const candidate = await sharp(buffer)
				.rotate()
				.resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true })
				.webp({ quality })
				.toBuffer();
			if (candidate.length <= MAX_COMPRESSED_FILE_BYTES) {
				const metadata = await sharp(candidate).metadata();
				const thumbnail = await sharp(candidate)
					.resize(THUMB_SIZE_PX, THUMB_SIZE_PX, { fit: 'inside', withoutEnlargement: true })
					.webp({ quality: 72 })
					.toBuffer();
				const thumbMetadata = await sharp(thumbnail).metadata();
				return {
					original: candidate,
					thumbnail,
					width: Number(metadata.width || 0) || null,
					height: Number(metadata.height || 0) || null,
					thumbnailWidth: Number(thumbMetadata.width || 0) || null,
					thumbnailHeight: Number(thumbMetadata.height || 0) || null,
				};
			}
		}
	}

	throw new Error('Unable to compress image under 5 MB');
}

function isHeicLikeInput(mimeType, fileName = '') {
	const normalizedMimeType = String(mimeType || '').toLowerCase();
	if (normalizedMimeType === 'image/heic' || normalizedMimeType === 'image/heif') return true;
	return /\.(heic|heif)$/i.test(String(fileName || '').trim());
}

async function normalizeSourceImageBuffer(sourceBuffer, mimeType, fileName = '') {
	if (!isHeicLikeInput(mimeType, fileName)) return sourceBuffer;
	try {
		return Buffer.from(await heicConvert({
			buffer: sourceBuffer,
			format: 'JPEG',
			quality: 0.92,
		}));
	} catch (error) {
		throw new Error(`HEIC/HEIF conversion failed: ${error && error.message ? error.message : String(error)}`);
	}
}

async function persistImageRecord({ prisma, uploadDir, access, userId, sourceBuffer, mimeType, fileName = '', sourceUrl = null, clientUploadId = null }) {
	const normalizedSourceBuffer = await normalizeSourceImageBuffer(sourceBuffer, mimeType, fileName);
	const compressed = await compressImage(normalizedSourceBuffer);
	const noteImage = await prisma.noteImage.create({
		data: {
			docId: access.docId,
			sourceWorkspaceId: access.sourceWorkspaceId,
			sourceNoteId: access.sourceNoteId,
			uploadedByUserId: userId,
			storageKey: '',
			originalPath: '',
			thumbnailPath: '',
			mimeType,
			byteSize: compressed.original.length,
			width: compressed.width,
			height: compressed.height,
			thumbnailWidth: compressed.thumbnailWidth,
			thumbnailHeight: compressed.thumbnailHeight,
			sourceUrl,
			fileName: path.basename(String(fileName || '')) || null,
			clientUploadId,
		},
	});

	const baseRelativeDir = path.join('users', userId, 'notes', noteImage.id);
	const absoluteDir = path.join(uploadDir, baseRelativeDir);
	await fs.promises.mkdir(absoluteDir, { recursive: true });

	const originalRelativePath = path.join(baseRelativeDir, 'original.webp');
	const thumbnailRelativePath = path.join(baseRelativeDir, 'thumb.webp');
	await Promise.all([
		fs.promises.writeFile(path.join(uploadDir, originalRelativePath), compressed.original),
		fs.promises.writeFile(path.join(uploadDir, thumbnailRelativePath), compressed.thumbnail),
	]);

	const updated = await prisma.noteImage.update({
		where: { id: noteImage.id },
		data: {
			storageKey: noteImage.id,
			originalPath: originalRelativePath.replace(/\\/g, '/'),
			thumbnailPath: thumbnailRelativePath.replace(/\\/g, '/'),
		},
	});

	queueNoteImageOcr(prisma, updated.id);
	return updated;
}

// The id the app gives a photo when it's queued on the device (noteMediaStore's createId, shaped
// `note-image:<ms>:<random>`). Anything else is treated as no id at all, and the photo is saved
// the old way.
const CLIENT_UPLOAD_ID_PATTERN = /^[A-Za-z0-9:_-]{8,120}$/;

function readClientUploadId(value) {
	const id = String(value ?? '').trim();
	return CLIENT_UPLOAD_ID_PATTERN.test(id) ? id : null;
}

function findUploadAlreadySaved(prisma, { docId, userId, clientUploadId }) {
	return prisma.noteImage.findFirst({ where: { docId, uploadedByUserId: userId, clientUploadId } });
}

/**
 * Saves one uploaded photo, once.
 *
 * A photo arrives twice more often than you'd think: a double tap on Add, the PWA and a browser tab
 * both draining the same queue on the device, or (the one a phone on two bars actually hits) the
 * upload lands, the answer gets lost on the way back, and the app sends it again. Matching on name
 * and size can't catch any of that, because the server re-encodes every photo, so the device sends
 * the id it gave the photo when it queued it, and the server keeps one photo per id per person per
 * note. Two copies racing each other both get past the lookup; the unique index stops the second,
 * and it answers with the first.
 *
 * Gives back `{ image, created }`. `image` is null when that upload was saved before and has since
 * been deleted: sending it again must not bring it back.
 */
async function saveUploadedImage({ prisma, uploadDir, access, userId, sourceBuffer, mimeType, fileName = '', clientUploadId = null }) {
	const key = { docId: access.docId, userId, clientUploadId };
	if (clientUploadId) {
		const earlier = await findUploadAlreadySaved(prisma, key);
		if (earlier) return { image: earlier.deletedAt ? null : earlier, created: false };
	}
	try {
		const image = await persistImageRecord({ prisma, uploadDir, access, userId, sourceBuffer, mimeType, fileName, clientUploadId });
		return { image, created: true };
	} catch (error) {
		if (clientUploadId && error && error.code === 'P2002') {
			const winner = await findUploadAlreadySaved(prisma, key);
			if (winner) return { image: winner.deletedAt ? null : winner, created: false };
		}
		throw error;
	}
}

function mapNoteImage(image) {
	return {
		id: image.id,
		docId: image.docId,
		sourceWorkspaceId: image.sourceWorkspaceId,
		sourceNoteId: image.sourceNoteId,
		mimeType: image.mimeType,
		byteSize: image.byteSize,
		width: image.width,
		height: image.height,
		thumbnailWidth: image.thumbnailWidth,
		thumbnailHeight: image.thumbnailHeight,
		sourceUrl: image.sourceUrl || null,
		fileName: image.fileName || null,
		// So the device that sent it can tell its own queued copy from this one (and stop showing
		// both). A random id from that device; it means nothing to anyone else.
		clientUploadId: image.clientUploadId || null,
		assetStatus: image.assetStatus,
		ocrStatus: image.ocrStatus,
		ocrText: image.ocrText || '',
		ocrError: image.ocrError || null,
		createdAt: image.createdAt.toISOString(),
		updatedAt: image.updatedAt.toISOString(),
		originalUrl: toPublicUploadPath(image.originalPath),
		thumbnailUrl: toPublicUploadPath(image.thumbnailPath),
	};
}

function mapNoteLink(link) {
	return {
		id: link.id,
		docId: link.docId,
		sourceWorkspaceId: link.sourceWorkspaceId,
		sourceNoteId: link.sourceNoteId,
		normalizedUrl: link.normalizedUrl,
		originalUrl: link.originalUrl,
		hostname: link.hostname,
		rootDomain: link.rootDomain,
		siteName: link.siteName || null,
		title: link.title || null,
		description: link.description || null,
		mainContent: link.mainContent || null,
		imageUrl: link.imageUrl || null,
		metadataJson: link.metadataJson && typeof link.metadataJson === 'object' ? link.metadataJson : null,
		imageUrls: Array.isArray(link.imageUrls) ? link.imageUrls.filter((value) => typeof value === 'string') : [],
		sortOrder: Number(link.sortOrder || 0),
		status: link.status,
		errorMessage: link.errorMessage || null,
		createdAt: link.createdAt.toISOString(),
		updatedAt: link.updatedAt.toISOString(),
	};
}

// Every document query that feeds mapNoteDocument must include this, so the mapper
// always has the newest live version and a count of the live ones.
const LATEST_DOCUMENT_VERSION_INCLUDE = {
	versions: {
		where: { deletedAt: null },
		orderBy: { versionNumber: 'desc' },
		take: 1,
	},
	_count: {
		select: { versions: { where: { deletedAt: null } } },
	},
};

// The document list keeps the old flat shape (fileName, ocrText, originalUrl, …) filled
// from the latest version, plus version info on top. The client stores and search code
// read those flat fields today, so they keep working while the new Documents tab is
// built on top of the same payload.
function mapNoteDocument(document) {
	const latest = Array.isArray(document.versions) ? document.versions[0] : null;
	// A document with no live version has nothing to show or download. Upload never
	// leaves one behind (it cleans up after itself), so this is belt and braces.
	if (!latest) return null;
	return {
		id: document.id,
		docId: document.docId,
		sourceWorkspaceId: document.sourceWorkspaceId,
		sourceNoteId: document.sourceNoteId,
		versionCount: Number(document._count?.versions || 1),
		latestVersionId: latest.id,
		latestVersionNumber: latest.versionNumber,
		uploadedByUserId: latest.uploadedByUserId,
		// The document's name: what somebody renamed it to, with the latest version's extension,
		// or else the latest version's file name. Everything that shows or downloads a document
		// reads this, so a rename reaches all of them at once. `originalFileName` is the file as
		// uploaded, for duplicate checks; each version keeps its own in the version list.
		fileName: document.displayName ? `${document.displayName}${attachmentNameExtension(latest.fileName)}` : latest.fileName,
		originalFileName: latest.fileName,
		displayName: document.displayName || null,
		fileExtension: latest.fileExtension,
		mimeType: latest.mimeType,
		byteSize: latest.byteSize,
		pageCount: latest.pageCount,
		previewWidth: latest.previewWidth,
		previewHeight: latest.previewHeight,
		thumbnailWidth: latest.thumbnailWidth,
		thumbnailHeight: latest.thumbnailHeight,
		ocrStatus: latest.ocrStatus,
		ocrText: latest.ocrText || '',
		ocrError: latest.ocrError || null,
		// Only set while a scan is actually being read, so the client can show which page it's on
		// and work out how much longer it has (see server/documentOcrQueue.js).
		ocrPagesTotal: latest.ocrPagesTotal ?? null,
		ocrPagesDone: latest.ocrPagesDone ?? null,
		ocrStartedAt: latest.ocrStartedAt ? latest.ocrStartedAt.toISOString() : null,
		createdAt: document.createdAt.toISOString(),
		updatedAt: document.updatedAt.toISOString(),
		versionCreatedAt: latest.createdAt.toISOString(),
		conversionStatus: latest.conversionStatus,
		viewPdfUrl: latest.viewPdfPath ? toPublicUploadPath(latest.viewPdfPath) : null,
		originalUrl: toPublicUploadPath(latest.originalPath),
		previewUrl: toPublicUploadPath(latest.previewPath),
		thumbnailUrl: toPublicUploadPath(latest.thumbnailPath),
	};
}

function mapNoteDocumentVersion(version, hasMarkup) {
	return {
		id: version.id,
		versionNumber: version.versionNumber,
		uploadedByUserId: version.uploadedByUserId,
		fileName: version.fileName,
		fileExtension: version.fileExtension,
		mimeType: version.mimeType,
		byteSize: version.byteSize,
		pageCount: version.pageCount,
		createdAt: version.createdAt.toISOString(),
		conversionStatus: version.conversionStatus,
		hasMarkup,
		viewPdfUrl: version.viewPdfPath ? toPublicUploadPath(version.viewPdfPath) : null,
		originalUrl: toPublicUploadPath(version.originalPath),
		previewUrl: toPublicUploadPath(version.previewPath),
		thumbnailUrl: toPublicUploadPath(version.thumbnailPath),
	};
}

/**
 * A document already on this note holding the same file. Attaching the same PDF twice leaves two
 * identical rows that then drift apart as people mark them up, and nobody knows which is "the" one.
 */
async function findDuplicateNoteDocument(prisma, docId, file) {
	const documents = await prisma.noteDocument.findMany({
		where: { docId, deletedAt: null },
		include: { versions: { where: { deletedAt: null }, orderBy: { versionNumber: 'desc' }, take: 1 } },
	});
	return documents.find((document) => isSameStoredFile(document.versions[0], file)) || null;
}

function loadNoteDocumentWithVersions(prisma, documentId) {
	return prisma.noteDocument.findUnique({
		where: { id: documentId },
		include: { versions: { where: { deletedAt: null }, orderBy: { versionNumber: 'desc' } } },
	});
}

/** The version history one document: newest first, each saying whether anyone has marked it up. */
async function buildVersionListResponse(prisma, noteDocument) {
	const versions = liveVersionsNewestFirst(noteDocument.versions);
	const markedUp = new Set(await listVersionsWithMarkup(prisma, versions.map((version) => version.id)));
	return {
		documentId: noteDocument.id,
		latestVersionNumber: noteDocument.latestVersionNumber,
		keepAutomatically: MAX_AUTOMATIC_VERSIONS,
		versions: versions.map((version) => mapNoteDocumentVersion(version, markedUp.has(String(version.id)))),
	};
}

/**
 * Soft-deletes versions and removes their files. Their markup row goes with the version row itself
 * (cascade), and nothing else points at them.
 */
async function deleteDocumentVersions(prisma, uploadDir, versions) {
	if (!versions || versions.length === 0) return;
	await prisma.noteDocumentVersion.updateMany({
		where: { id: { in: versions.map((version) => version.id) } },
		data: { deletedAt: new Date() },
	});
	await Promise.allSettled(versions.flatMap((version) => [
		version.originalPath,
		version.previewPath,
		version.thumbnailPath,
		version.viewPdfPath,
	].filter(Boolean).map((relativePath) => fs.promises.rm(path.join(uploadDir, relativePath), { force: true }))));
}

/**
 * Streams a multipart document upload to <uploadDir>/.incoming and resolves once every file has
 * completely landed (the write stream's `close`, not `finish`: Windows won't move a file that's
 * still open). Nothing is held in memory, so a 250 MB print set costs 250 MB of disk, not of RAM.
 * The caller moves the files it wants — createDocumentVersion renames them into place — and calls
 * cleanup() when it's done, which removes whatever is left behind.
 */
function receiveDocumentUpload(req, { uploadDir, maxFiles = MAX_FILES_PER_UPLOAD, admit = null }) {
	const incomingDir = path.join(uploadDir, INCOMING_DIR_NAME);
	fs.mkdirSync(incomingDir, { recursive: true });
	const fields = new Map();
	const files = [];
	const writes = [];
	let fileError = null;
	const cleanup = () => Promise.all(files.map((entry) => fs.promises.rm(entry.tempPath, { force: true }).catch(() => undefined)));
	// `admit(fields)` is the access check, as a promise of { error } or { access }, or null while it
	// can't be asked yet (the note's id hasn't arrived). Each file waits for it, paused, and is only
	// written to disk once it says yes. A refused upload is still read to the end, and kept nowhere:
	// answering before the body is in breaks the connection, and the device retries all of it.
	let admission = null;
	const admitted = () => {
		if (!admit) return Promise.resolve({});
		if (!admission) {
			const asked = admit(fields);
			if (asked) admission = Promise.resolve(asked).catch(() => ({ error: { status: 500, body: { error: 'Internal server error' } } }));
		}
		return admission;
	};

	return new Promise((resolve) => {
		const bb = Busboy({
			headers: req.headers,
			limits: { files: maxFiles, fileSize: MAX_DOCUMENT_FILE_BYTES, fields: 8 },
		});
		const settle = () => resolve({ fields, files, error: fileError, cleanup });

		bb.on('field', (name, value) => fields.set(name, String(value || '').trim()));

		bb.on('file', (_fieldname, file, info) => {
			const mimeType = String(info.mimeType || '').toLowerCase();
			const fileName = String(info.filename || '').trim() || 'document';
			if (!isSupportedNoteDocument(fileName, mimeType)) {
				fileError = 'Unsupported document type';
				file.resume();
				return;
			}
			const check = admitted();
			if (!check) {
				fileError = fileError || 'docId must come before the files';
				file.resume();
				return;
			}
			file.pause();
			writes.push(check.then((verdict) => new Promise((done) => {
				if (verdict && verdict.error) {
					file.on('end', done);
					file.resume();
					return;
				}
				const entry = { fileName, mimeType, tempPath: path.join(incomingDir, `${crypto.randomUUID()}.part`), byteSize: 0 };
				files.push(entry);
				const out = fs.createWriteStream(entry.tempPath);
				file.on('data', (chunk) => {
					entry.byteSize += chunk.length;
				});
				file.on('limit', () => {
					fileError = 'File too large';
				});
				out.on('close', done);
				out.on('error', (err) => {
					fileError = fileError || err.message || 'Upload failed';
					file.unpipe(out);
					file.resume();
					done();
				});
				file.pipe(out);
			})));
		});

		// Signal lost or the tab closed mid-upload: the form never finishes, so tidy up after it.
		req.on('close', () => {
			if (req.complete) return;
			void Promise.all(writes).then(cleanup);
		});

		bb.on('error', (err) => {
			fileError = err.message || 'Upload failed';
			void Promise.all(writes).then(settle);
		});

		bb.on('finish', () => {
			// Busboy has read the whole form; wait for every file to finish reaching the disk too.
			void Promise.all(writes).then(settle);
		});

		req.pipe(bb);
	});
}

function noteLinkNeedsResolution(link) {
	if (!link || typeof link !== 'object') return false;
	// FAILED means the server already attempted resolution and the URL could not
	// be fetched (paywall, bot-block, timeout). Treat it as terminal – do not
	// re-attempt automatically to avoid hammering the same failing endpoint.
	if (link.status === 'FAILED') return false;
	return link.status !== 'READY'
		|| (!link.title && !link.description && !link.mainContent)
		|| !link.imageUrl
		|| isLikelyBadPreviewImageUrl(link.imageUrl);
}

async function hydrateNoteLinkRows(prisma, rows) {
	if (!Array.isArray(rows) || rows.length === 0) return [];
	let mutated = false;
	for (const row of rows) {
		if (!noteLinkNeedsResolution(row)) continue;
		mutated = true;
		try {
			const resolved = await resolveNoteLinkPreview(row.originalUrl || row.normalizedUrl);
			await prisma.noteLink.update({
				where: { id: row.id },
				data: {
					hostname: resolved.hostname,
					rootDomain: resolved.rootDomain,
					siteName: resolved.siteName,
					title: resolved.title,
					description: resolved.description,
					mainContent: resolved.mainContent,
					imageUrl: resolved.imageUrl,
					metadataJson: resolved.metadataJson,
					imageUrls: resolved.imageUrls,
					status: 'READY',
					errorMessage: null,
				},
			});
		} catch (error) {
			await prisma.noteLink.update({
				where: { id: row.id },
				data: {
					status: 'FAILED',
					errorMessage: error && error.message ? error.message : 'Link preview resolution failed',
				},
			});
		}
	}
	if (!mutated) return rows;
	return prisma.noteLink.findMany({
		where: {
			docId: rows[0].docId,
			deletedAt: null,
		},
		orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
	});
}

// Writes one version's files and fills in its row. Files live in their own folder per
// version (users/<uploader>/documents/<versionId>/), which is also how /uploads/ access
// checks find the row again (see server/uploadAccess.js).
async function createDocumentVersion({ prisma, uploadDir, noteDocumentId, versionNumber, userId, sourcePath, byteSize, fileName, mimeType, convertOffice = false, ocrDocuments = false }) {
	const fileExtension = getNormalizedDocumentExtension(fileName, mimeType);
	const version = await prisma.noteDocumentVersion.create({
		data: {
			noteDocumentId,
			versionNumber,
			uploadedByUserId: userId,
			originalPath: '',
			previewPath: '',
			thumbnailPath: '',
			fileName: path.basename(String(fileName || `document.${fileExtension || 'bin'}`)),
			fileExtension,
			mimeType,
			byteSize,
			// Office files wait for a PDF copy only when Gotenberg is set up; the queue picks them up.
			conversionStatus: convertOffice && isConvertibleDocumentExtension(fileExtension) ? 'PENDING' : 'NOT_NEEDED',
		},
	});

	const baseRelativeDir = ['users', userId, 'documents', version.id].join('/');
	const fileBaseName = sanitizeBaseName(fileName);
	const originalRelativePath = `${baseRelativeDir}/${fileBaseName || 'document'}.${fileExtension}`;
	const previewRelativePath = `${baseRelativeDir}/preview.webp`;
	const thumbnailRelativePath = `${baseRelativeDir}/thumb.webp`;
	const absoluteOriginalPath = path.join(uploadDir, originalRelativePath);

	try {
		await fs.promises.mkdir(path.join(uploadDir, baseRelativeDir), { recursive: true });
		// The upload is already on disk: move it into place instead of reading it back into memory.
		await moveFile(sourcePath, absoluteOriginalPath);

		// In a worker thread, straight from the file, so a big print set doesn't stall the server.
		const extracted = await extractDocumentTextInWorker({
			filePath: absoluteOriginalPath,
			extension: fileExtension,
		});
		const preview = await createDocumentPreviewBuffers({
			fileName,
			extension: fileExtension,
			extractedText: extracted.text,
		});

		await Promise.all([
			fs.promises.writeFile(path.join(uploadDir, previewRelativePath), preview.previewBuffer),
			fs.promises.writeFile(path.join(uploadDir, thumbnailRelativePath), preview.thumbnailBuffer),
		]);

		// A scan has no text layer, so extraction legitimately returns nothing and throws no
		// error. Calling that COMPLETE is what made scanned PDFs look processed while holding no
		// text at all and never showing up in search — leave it PENDING and let the OCR queue
		// read the pages instead. Only files we can actually render qualify; a .txt that really
		// is empty is finished, not waiting.
		//
		// `ocrDocuments` is load-bearing, not a nicety: on a deployment with OCR switched off
		// there is nothing to come and pick a PENDING row up, so marking one would leave every
		// scan reading "waiting to read text" forever.
		const awaitsOcr = ocrDocuments
			&& !extracted.errorMessage
			&& !String(extracted.text || '').trim()
			&& canOcrDocumentExtension(fileExtension);

		return await prisma.noteDocumentVersion.update({
			where: { id: version.id },
			data: {
				originalPath: originalRelativePath,
				previewPath: previewRelativePath,
				thumbnailPath: thumbnailRelativePath,
				pageCount: extracted.pageCount,
				previewWidth: preview.previewWidth,
				previewHeight: preview.previewHeight,
				thumbnailWidth: preview.thumbnailWidth,
				thumbnailHeight: preview.thumbnailHeight,
				ocrStatus: extracted.errorMessage ? 'FAILED' : (awaitsOcr ? 'PENDING' : 'COMPLETE'),
				ocrText: extracted.text || '',
				ocrError: extracted.errorMessage ? String(extracted.errorMessage).slice(0, 2000) : null,
			},
		});
	} catch (error) {
		// Half-written versions are worse than none: a row pointing at missing files
		// shows up as a broken download on every device. Undo and let the caller report.
		await prisma.noteDocumentVersion.delete({ where: { id: version.id } }).catch(() => undefined);
		await fs.promises.rm(path.join(uploadDir, baseRelativeDir), { recursive: true, force: true }).catch(() => undefined);
		throw error;
	}
}

async function persistDocumentRecord({ prisma, uploadDir, access, userId, sourcePath, byteSize, fileName, mimeType, convertOffice = false, ocrDocuments = false }) {
	if (!isSupportedNoteDocument(fileName, mimeType)) {
		throw new Error('Unsupported document type');
	}
	const noteDocument = await prisma.noteDocument.create({
		data: {
			docId: access.docId,
			sourceWorkspaceId: access.sourceWorkspaceId,
			sourceNoteId: access.sourceNoteId,
			uploadedByUserId: userId,
			latestVersionNumber: 1,
		},
	});
	try {
		await createDocumentVersion({
			prisma,
			uploadDir,
			noteDocumentId: noteDocument.id,
			versionNumber: 1,
			userId,
			sourcePath,
			byteSize,
			fileName,
			mimeType,
			convertOffice,
			ocrDocuments,
		});
	} catch (error) {
		await prisma.noteDocument.delete({ where: { id: noteDocument.id } }).catch(() => undefined);
		throw error;
	}
	return prisma.noteDocument.findUnique({
		where: { id: noteDocument.id },
		include: LATEST_DOCUMENT_VERSION_INCLUDE,
	});
}

async function syncNoteLinks({ prisma, access, userId, links, hydrate = true }) {
	const seeds = [];
	const seen = new Set();
	for (const entry of Array.isArray(links) ? links : []) {
		const seed = buildLinkSeed(entry && typeof entry === 'object' ? entry.url : '', entry && typeof entry === 'object' ? entry.sortOrder : 0);
		if (!seed || seen.has(seed.normalizedUrl)) continue;
		seen.add(seed.normalizedUrl);
		seeds.push(seed);
	}

	const existingRows = await prisma.noteLink.findMany({
		where: {
			docId: access.docId,
		},
		orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
	});
	const existingByUrl = new Map(existingRows.map((row) => [row.normalizedUrl, row]));
	const activeUrls = new Set(seeds.map((seed) => seed.normalizedUrl));

	for (const seed of seeds) {
		const current = existingByUrl.get(seed.normalizedUrl);
		await prisma.noteLink.upsert({
			where: {
				docId_normalizedUrl: {
					docId: access.docId,
					normalizedUrl: seed.normalizedUrl,
				},
			},
			update: {
				sourceWorkspaceId: access.sourceWorkspaceId,
				sourceNoteId: access.sourceNoteId,
				createdByUserId: userId || null,
				originalUrl: seed.originalUrl,
				hostname: seed.hostname,
				rootDomain: seed.rootDomain,
				sortOrder: seed.sortOrder,
				deletedAt: null,
				// Preserve READY and FAILED statuses - resolution was already attempted
				// for both. Only reset to PENDING for truly new rows or rows that were
				// previously soft-deleted (re-added after removal).
				status: current && !current.deletedAt ? current.status : 'PENDING',
				errorMessage: current && !current.deletedAt ? current.errorMessage : null,
			},
			create: {
				docId: access.docId,
				sourceWorkspaceId: access.sourceWorkspaceId,
				sourceNoteId: access.sourceNoteId,
				createdByUserId: userId || null,
				normalizedUrl: seed.normalizedUrl,
				originalUrl: seed.originalUrl,
				hostname: seed.hostname,
				rootDomain: seed.rootDomain,
				sortOrder: seed.sortOrder,
				status: 'PENDING',
			},
		});
	}

	for (const row of existingRows) {
		if (activeUrls.has(row.normalizedUrl) || row.deletedAt) continue;
		await prisma.noteLink.update({
			where: { id: row.id },
			data: { deletedAt: new Date() },
		});
	}

	const rows = await prisma.noteLink.findMany({
		where: {
			docId: access.docId,
			deletedAt: null,
		},
		orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
	});

	if (!hydrate) return rows;
	return hydrateNoteLinkRows(prisma, rows);
}

// The app waits 45 s for /api/note-media/import-url (importNoteImageUrl in noteMediaApi.ts).
// The download gets 30 of them so there's time left to resize, store and answer; a slower
// download fails here with a message instead of the app timing out with none.
const IMPORT_URL_TIMEOUT_MS = 30_000;

// Through outboundFetch, like link previews: this used to fetch any address it was given,
// keep whatever image came back and run OCR on it, and its error text said which internal
// hosts and ports were alive.
async function fetchImportUrlBuffer(imageUrl) {
	const result = await fetchUserUrl(imageUrl, {
		timeoutMs: IMPORT_URL_TIMEOUT_MS,
		maxBytes: MAX_IMPORT_URL_BYTES,
		overflow: 'error',
		headers: { accept: 'image/*', 'user-agent': 'FreemanNotes Image Import/1.0' },
		expectContentType: (contentType) => contentType.startsWith('image/'),
		unexpectedContentTypeMessage: 'URL did not return an image',
		tooLargeMessage: 'Image URL is too large',
	});
	const mimeType = result.contentType.split(';')[0].trim();
	return { buffer: result.body, mimeType };
}

async function buildAccessibleDocContext(prisma, userId) {
	const [memberships, placements] = await Promise.all([
		prisma.workspaceMember.findMany({
			where: {
				userId,
				workspace: { is: { deletedAt: null } },
			},
			select: {
				workspaceId: true,
				role: true,
				workspace: { select: { name: true, systemKind: true, ownerUserId: true } },
			},
		}),
		prisma.noteSharePlacement.findMany({
			where: {
				userId,
				deletedAt: null,
				collaborator: { revokedAt: null },
			},
			select: {
				id: true,
				targetWorkspaceId: true,
				folderName: true,
				collaborator: {
					select: { docId: true, sourceWorkspaceId: true, sourceNoteId: true, role: true },
				},
				invitation: {
					select: { inviter: { select: { name: true, email: true } } },
				},
			},
		}),
	]);

	const docContext = new Map();
	const workspaceIds = memberships.map((membership) => membership.workspaceId);
	for (const membership of memberships) {
		docContext.set(`workspace:${membership.workspaceId}`, {
			kind: membership.workspace.systemKind === 'SHARED_WITH_ME' ? 'shared-workspace' : 'workspace',
			label: normalizeWorkspaceLabel(membership.workspace),
			workspaceId: membership.workspaceId,
			openWorkspaceId: membership.workspaceId,
			openNoteId: null,
			folderName: null,
			// Whether this user may write to the workspace's notes. The share-to picker greys out the
			// rest instead of letting a pick fail afterwards; the Yjs socket enforces it either way.
			canEdit: membership.role !== 'VIEWER',
		});
	}
	for (const placement of placements) {
		const inviter = placement.invitation && placement.invitation.inviter
			? placement.invitation.inviter.name || placement.invitation.inviter.email || 'Shared'
			: 'Shared';
		docContext.set(placement.collaborator.docId, {
			kind: 'shared',
			label: placement.folderName ? `Shared / ${placement.folderName}` : `Shared / ${inviter}`,
			workspaceId: placement.collaborator.sourceWorkspaceId,
			noteId: placement.collaborator.sourceNoteId,
			openWorkspaceId: placement.targetWorkspaceId,
			openNoteId: `shared-placement:${placement.id}`,
			folderName: placement.folderName || null,
			canEdit: placement.collaborator.role === 'EDITOR',
		});
	}

	return { docContext, workspaceIds, sharedDocIds: placements.map((placement) => placement.collaborator.docId) };
}

function createNoteMediaRouter({ prisma, uploadDir, onWorkspaceMetadataChanged = null, documentConverter = null }) {
	if (!uploadDir) throw new Error('uploadDir is required');
	// Shared with the note-change path, so the two cannot disagree about who may hear about a note.
	const mediaRecipients = createNoteRecipientResolver({ prisma });
	/**
	 * Every media event goes through here so none can be published without a recipient list.
	 * Adding a call that forgets the filter is the mistake this wrapper exists to make hard.
	 */
	const publishNoteMediaMetadataChangeWithRecipients = (emit, access, reason, actorUserId = null) =>
		publishNoteMediaMetadataChange(emit, access, reason, mediaRecipients, actorUserId);
	void sweepStaleIncomingUploads(path.join(uploadDir, INCOMING_DIR_NAME));
	// A photo's text has been read: every device showing it refreshes that note's photos, which is
	// what clears the "Reading text…" spinner and puts the words into search. Nobody did this, so
	// no actor: it doesn't mark the card as changed by anyone.
	onNoteImageOcrFinished((image) => publishNoteMediaMetadataChangeWithRecipients(
		onWorkspaceMetadataChanged,
		{ docId: image.docId, sourceWorkspaceId: image.sourceWorkspaceId },
		'note-media-ocr'
	));

	// Office → PDF only when a Gotenberg container is configured (GOTENBERG_URL). Optional like Redis.
	const converter = documentConverter || createGotenbergConverter({
		url: process.env.GOTENBERG_URL,
		username: process.env.GOTENBERG_USERNAME,
		password: process.env.GOTENBERG_PASSWORD,
	});
	// Real first-page previews for PDFs and converted office files, made in the background.
	const thumbnailQueue = createDocumentThumbnailQueue({
		prisma,
		uploadDir,
		onUpdated: (target) => publishNoteMediaMetadataChangeWithRecipients(onWorkspaceMetadataChanged, target, 'note-documents-previewed'),
	});
	// Scanned PDFs — anything with no text layer of its own — get read page by page by PaddleOCR.
	// Declared before the conversion queue because that queue pokes it when an office file
	// finally has a PDF copy worth reading.
	const ocrQueue = createDocumentOcrQueue({
		prisma,
		uploadDir,
		// Progress and completion are the same kind of event as an upload: every device refreshes
		// that note's documents, which is how the page counter moves on the other tabs and how the
		// finished text reaches the offline search cache.
		onProgress: (target) => publishNoteMediaMetadataChangeWithRecipients(onWorkspaceMetadataChanged, target, 'note-documents-ocr-progress'),
		onComplete: (target) => publishNoteMediaMetadataChangeWithRecipients(onWorkspaceMetadataChanged, target, 'note-documents-ocr'),
	});
	const conversionQueue = createDocumentConversionQueue({
		prisma,
		uploadDir,
		converter,
		// The PDF copy of an office file can be huge too; read its text off the main thread.
		extractDocumentText: ({ buffer, extension }) => extractDocumentTextInWorker({ buffer, extension }),
		// Same event as upload/delete, so every device refreshes that note's documents and the
		// background download fetches the new PDF copy. A finished copy also has a first page to show.
		onConverted: (target) => {
			thumbnailQueue.scanSoon();
			// A scanned page inside a .docx only becomes readable once there's a PDF to render.
			ocrQueue.scanSoon();
			return publishNoteMediaMetadataChangeWithRecipients(onWorkspaceMetadataChanged, target, 'note-documents-converted');
		},
	});

	// Preferences → Storage asks "is the document converter up?". A short cache (and one shared
	// in-flight check) so a room full of people opening Preferences doesn't hammer Gotenberg.
	const CONVERTER_STATUS_CACHE_MS = 10_000;
	const CONVERTER_STATUS_REFRESH_MIN_MS = 3_000;
	let converterStatus = null;
	let converterStatusCheckedAt = 0;
	let converterStatusInFlight = null;
	function readConverterStatus({ refresh = false } = {}) {
		const age = Date.now() - converterStatusCheckedAt;
		if (converterStatus && age < (refresh ? CONVERTER_STATUS_REFRESH_MIN_MS : CONVERTER_STATUS_CACHE_MS)) {
			return Promise.resolve(converterStatus);
		}
		if (converterStatusInFlight) return converterStatusInFlight;
		converterStatusInFlight = (async () => {
			try {
				const health = converter.enabled ? await converter.checkHealth() : null;
				converterStatus = describeConverterHealth(converter.enabled, health);
				converterStatusCheckedAt = Date.now();
				return converterStatus;
			} finally {
				converterStatusInFlight = null;
			}
		})();
		return converterStatusInFlight;
	}

	const handleRequest = function handleRequest(req, res) {
		const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
		const pathname = url.pathname;
		const method = String(req.method || 'GET').toUpperCase();

		if (!enforceSameOrigin(req, res)) return true;

		// The galleries' bulk lists. POST only because a few hundred room ids don't fit in a URL;
		// nothing is changed. See attachmentListMany.js for why it exists and how access works.
		if ((pathname === '/api/note-media/list-many' || pathname === '/api/note-documents/list-many') && method === 'POST') {
			const isDocuments = pathname === '/api/note-documents/list-many';
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;
					const docIds = readListManyDocIds(await readJsonBody(req));
					if (!docIds) {
						jsonResponse(res, 400, { error: 'docIds must be an array of at most 200 note ids' });
						return;
					}
					const result = await listForManyDocs({
						rawDocIds: docIds,
						resolveRoomId: (rawDocId) => resolveDocRoomId(rawDocId, session.workspaceId || null),
						findRows: (roomIds) => (isDocuments
							? prisma.noteDocument.findMany({
								where: { docId: { in: roomIds }, deletedAt: null },
								orderBy: { createdAt: 'asc' },
								include: LATEST_DOCUMENT_VERSION_INCLUDE,
							})
							: prisma.noteImage.findMany({
								where: { docId: { in: roomIds }, deletedAt: null, assetStatus: 'READY' },
								orderBy: { createdAt: 'asc' },
							})),
						canRead: async (rawDocId) => {
							const accessResult = await ensureMediaAccess(prisma, session, rawDocId, {
								debugContext: isDocuments ? 'note-documents-list-many' : 'note-media-list-many',
							});
							return !accessResult.error;
						},
						mapRow: isDocuments ? mapNoteDocument : mapNoteImage,
					});
					jsonResponse(res, 200, isDocuments
						? { documentsByDocId: result.byDocId, denied: result.denied }
						: { imagesByDocId: result.byDocId, denied: result.denied });
				} catch (err) {
					console.error('[note-media] list-many error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		if (pathname === '/api/note-media' && method === 'GET') {
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;
					const rawDocId = url.searchParams.get('docId');
					const debugTraceId = normalizeMoveDebugTraceId(url.searchParams.get('debugTraceId') || req.headers['x-fn-debug-trace']);
					recordMoveDebugTrace(debugTraceId, 'note-media-request', {
						userId: String(session.userId || ''),
						sessionWorkspaceId: typeof session.workspaceId === 'string' ? session.workspaceId : null,
						rawDocId,
					});
					const accessResult = await ensureMediaAccess(prisma, session, rawDocId, {
						debugTraceId,
						debugContext: 'note-media-list',
					});
					if (accessResult.error) {
						recordMoveDebugTrace(debugTraceId, 'note-media-denied', {
							userId: String(session.userId || ''),
							rawDocId,
							status: accessResult.error.status,
						});
						jsonResponse(res, accessResult.error.status, accessResult.error.body);
						return;
					}
					recordMoveDebugTrace(debugTraceId, 'note-media-access', {
						userId: String(session.userId || ''),
						rawDocId,
						docId: accessResult.access.docId,
						sourceWorkspaceId: accessResult.access.sourceWorkspaceId,
						accessRole: accessResult.access.accessRole,
						canManage: accessResult.access.canManage === true,
						via: accessResult.access.via || null,
					});
					const images = await prisma.noteImage.findMany({
						where: {
							docId: accessResult.access.docId,
							deletedAt: null,
							assetStatus: 'READY',
						},
						orderBy: { createdAt: 'asc' },
					});
					recordMoveDebugTrace(debugTraceId, 'note-media-response', {
						docId: accessResult.access.docId,
						count: images.length,
					});
					jsonResponse(res, 200, { images: images.map(mapNoteImage), count: images.length });
				} catch (err) {
					console.error('[note-media] list error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		if (pathname === '/api/note-links' && method === 'GET') {
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;
					const accessResult = await ensureMediaAccess(prisma, session, url.searchParams.get('docId'));
					if (accessResult.error) {
						jsonResponse(res, accessResult.error.status, accessResult.error.body);
						return;
					}
					const links = await prisma.noteLink.findMany({
						where: {
							docId: accessResult.access.docId,
							deletedAt: null,
						},
						orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
					});
					// Return the current DB state directly — background hydration (triggered
					// by the sync POST and deduped by activeHydrations) is the sole mechanism
					// for URL resolution. Inline GET hydration was removed because running
					// concurrent URL fetches from every client retry caused rate-limiting.
					jsonResponse(res, 200, { links: links.map(mapNoteLink), count: links.length });
				} catch (err) {
					console.error('[note-links] list error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		if (pathname === '/api/note-documents' && method === 'GET') {
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;
					const accessResult = await ensureMediaAccess(prisma, session, url.searchParams.get('docId'));
					if (accessResult.error) {
						jsonResponse(res, accessResult.error.status, accessResult.error.body);
						return;
					}
					const rows = await prisma.noteDocument.findMany({
						where: {
							docId: accessResult.access.docId,
							deletedAt: null,
						},
						orderBy: { createdAt: 'asc' },
						include: LATEST_DOCUMENT_VERSION_INCLUDE,
					});
					const documents = rows.map(mapNoteDocument).filter(Boolean);
					jsonResponse(res, 200, { documents, count: documents.length });
				} catch (err) {
					console.error('[note-documents] list error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		// Where the OCR'd words sit on each page of a scan, so find-in-document can highlight a
		// hit the way it does in a digital PDF. Its own endpoint rather than a field on the
		// document list: on a long scan this is megabytes, and the list is refetched constantly.
		// Only the viewer asks for it, and only for the version it has open.
		if (pathname === '/api/note-documents/ocr-layout' && method === 'GET') {
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;
					const versionId = String(url.searchParams.get('versionId') || '').trim();
					if (!versionId) {
						jsonResponse(res, 400, { error: 'versionId is required' });
						return;
					}
					const version = await prisma.noteDocumentVersion.findUnique({
						where: { id: versionId },
						select: {
							deletedAt: true,
							ocrLayout: true,
							noteDocument: { select: { docId: true, deletedAt: true } },
						},
					});
					// Same shape of refusal for "gone" and "not yours": a 404 either way tells a
					// caller nothing about what exists, matching uploadAccess.js.
					if (!version || version.deletedAt || !version.noteDocument || version.noteDocument.deletedAt) {
						jsonResponse(res, 404, { error: 'Not found' });
						return;
					}
					const accessResult = await ensureMediaAccess(prisma, session, version.noteDocument.docId);
					if (accessResult.error) {
						jsonResponse(res, accessResult.error.status, accessResult.error.body);
						return;
					}
					jsonResponse(res, 200, { layout: version.ocrLayout || null });
				} catch (err) {
					console.error('[note-documents] ocr layout error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		// Every document this user can see, so each device can keep a copy (plan D3).
		if (pathname === '/api/note-documents/manifest' && method === 'GET') {
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;
					const { workspaceIds, sharedDocIds } = await buildAccessibleDocContext(prisma, session.userId);
					const manifest = await listManifestDocuments({
						prisma,
						workspaceIds,
						sharedDocIds,
						include: LATEST_DOCUMENT_VERSION_INCLUDE,
						mapDocument: mapNoteDocument,
					});
					// Devices decide what to download and delete from this. A service-worker copy
					// from an hour ago would be worse than no answer at all.
					res.setHeader('Cache-Control', 'no-store');
					jsonResponse(res, 200, manifest);
				} catch (err) {
					console.error('[note-documents] manifest error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		if (pathname === '/api/note-links/failures' && method === 'GET') {
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;
					const { docContext, workspaceIds, sharedDocIds } = await buildAccessibleDocContext(prisma, session.userId);
					const docWhere = [];
					if (workspaceIds.length > 0) docWhere.push({ workspaceId: { in: workspaceIds } });
					if (sharedDocIds.length > 0) docWhere.push({ docId: { in: sharedDocIds } });
					if (docWhere.length === 0) {
						jsonResponse(res, 200, { failures: [], count: 0 });
						return;
					}
					const docs = await prisma.document.findMany({
						where: { OR: docWhere },
						select: { docId: true, workspaceId: true, state: true },
					});
					const docIds = docs.map((doc) => doc.docId);
					const failedLinks = docIds.length > 0 ? await prisma.noteLink.findMany({
						where: {
							docId: { in: docIds },
							deletedAt: null,
							status: 'FAILED',
						},
						orderBy: [{ updatedAt: 'desc' }, { sortOrder: 'asc' }],
					}) : [];
					const titleByDocId = new Map();
					for (const doc of docs) {
						// An encrypted note's row is empty by design (its content lives in the relay, where
						// this can't read it), and one row that won't decode mustn't fail everyone's list.
						let title = '';
						if (doc.state && doc.state.length > 0) {
							try {
								title = decodeDocumentState(doc.state).title;
							} catch {
								// Left untitled.
							}
						}
						titleByDocId.set(doc.docId, title || '(untitled)');
					}
					const failures = failedLinks.map((link) => {
						const context = docContext.get(link.docId) || docs.find((doc) => doc.docId === link.docId);
						const fallbackWorkspaceId = context && typeof context === 'object' && 'workspaceId' in context ? context.workspaceId : null;
						const noteId = context && typeof context === 'object' && 'noteId' in context && context.noteId
							? context.noteId
							: (String(link.docId).includes(':') ? String(link.docId).split(':').slice(1).join(':') : link.docId);
						return {
							id: link.id,
							docId: link.docId,
							noteId,
							noteTitle: titleByDocId.get(link.docId) || '(untitled)',
							originalUrl: link.originalUrl,
							rootDomain: link.rootDomain,
							errorMessage: link.errorMessage || 'Link preview resolution failed',
							updatedAt: link.updatedAt.toISOString(),
							openWorkspaceId: context && typeof context === 'object' && 'openWorkspaceId' in context ? context.openWorkspaceId || fallbackWorkspaceId : fallbackWorkspaceId,
							openNoteId: context && typeof context === 'object' && 'openNoteId' in context ? context.openNoteId || noteId : noteId,
							folderName: context && typeof context === 'object' && 'folderName' in context ? context.folderName || null : null,
						};
					});
					jsonResponse(res, 200, { failures, count: failures.length });
				} catch (err) {
					console.error('[note-links] failures error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		if (pathname === '/api/note-links/sync' && method === 'POST') {
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;
					const body = await readJsonBody(req);
					if (!body || typeof body !== 'object') {
						jsonResponse(res, 400, { error: 'Request body must be a JSON object' });
						return;
					}
					const accessResult = await ensureMediaAccess(prisma, session, body.docId, { requireEdit: true });
					if (accessResult.error) {
						jsonResponse(res, accessResult.error.status, accessResult.error.body);
						return;
					}
					// Upsert link rows immediately (fast – no URL fetching) and
					// respond so the client can show the placeholder right away.
					const pendingRows = await syncNoteLinks({
						prisma,
						access: accessResult.access,
						userId: session.userId,
						links: Array.isArray(body.links) ? body.links : [],
						hydrate: false,
					});
					await publishNoteMediaMetadataChangeWithRecipients(onWorkspaceMetadataChanged, accessResult.access, 'note-links-updated', session.userId);
					jsonResponse(res, 200, { links: pendingRows.map(mapNoteLink), count: pendingRows.length });
					// Resolve URL metadata in the background. When hydration
					// finishes, emit a second event so all clients refresh and
					// replace placeholders with real preview data.
					// activeHydrations prevents multiple concurrent URL fetches for the same
					// doc when Yjs fires many afterTransaction events on reconnect.
					const hydrationDocId = accessResult.access.docId;
					if (pendingRows.some(noteLinkNeedsResolution) && !activeHydrations.has(hydrationDocId)) {
						activeHydrations.add(hydrationDocId);
						setImmediate(async () => {
							try {
								const hydratedRows = await hydrateNoteLinkRows(prisma, pendingRows);
								// hydrateNoteLinkRows returns the original array reference when
								// nothing changed; a new array means at least one row was mutated.
								if (hydratedRows !== pendingRows) {
									await publishNoteMediaMetadataChangeWithRecipients(onWorkspaceMetadataChanged, accessResult.access, 'note-links-updated', session.userId);
								}
							} catch (err) {
								console.error('[note-links] background hydration error:', err && err.message ? err.message : String(err));
							} finally {
								activeHydrations.delete(hydrationDocId);
							}
						});
					}
				} catch (err) {
					console.error('[note-links] sync error:', err.message);
					jsonResponse(res, 400, { error: err.message || 'Link sync failed' });
				}
			})();
			return true;
		}

		if (pathname === '/api/note-links/flush-orphaned' && method === 'POST') {
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;
					const { userId } = session;

					// Find all active (non-deleted) NoteLink rows the user created.
					const activeLinks = await prisma.noteLink.findMany({
						where: { createdByUserId: userId, deletedAt: null },
						select: { id: true, docId: true, normalizedUrl: true },
					});

					if (activeLinks.length === 0) {
						jsonResponse(res, 200, { removed: 0 });
						return;
					}

					// Group by docId so we read each Yjs doc at most once.
					const byDocId = new Map();
					for (const link of activeLinks) {
						if (!byDocId.has(link.docId)) byDocId.set(link.docId, []);
						byDocId.get(link.docId).push(link);
					}

					const orphanIds = [];

					for (const [docId, links] of byDocId) {
						let yjsUrls = null;
						try {
							const row = await prisma.document.findUnique({
								where: { docId },
								select: { state: true },
							});
							if (row && row.state) {
								const decoded = decodeDocumentState(row.state);
								const raw = decoded.metadata && Array.isArray(decoded.metadata.urlPreviewLinks)
									? decoded.metadata.urlPreviewLinks
									: [];
								// Normalize the Yjs URL list the same way the client does.
								yjsUrls = new Set(
									raw
										.map((v) => {
											if (typeof v !== 'string') return null;
											const trimmed = v.trim();
											if (!trimmed) return null;
											try { return new URL(/^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`).toString().replace(/#.*$/, ''); }
											catch { return null; }
										})
										.filter(Boolean)
								);
							}
						} catch {
							// If the doc can't be decoded, skip it rather than deleting everything.
							continue;
						}

						// If the Yjs doc has no urlPreviewLinks at all (empty array or
						// missing field), every NoteLink row for this doc is orphaned.
						// If the doc couldn't be read (yjsUrls still null), skip.
						if (yjsUrls === null) continue;

						for (const link of links) {
							if (!yjsUrls.has(link.normalizedUrl)) {
								orphanIds.push(link.id);
							}
						}
					}

					if (orphanIds.length > 0) {
						await prisma.noteLink.updateMany({
							where: { id: { in: orphanIds } },
							data: { deletedAt: new Date() },
						});
					}

					console.log(`[note-links] flush-orphaned: removed ${orphanIds.length} of ${activeLinks.length} links for userId=${userId}`);
					jsonResponse(res, 200, { removed: orphanIds.length, checked: activeLinks.length });
				} catch (err) {
					console.error('[note-links] flush-orphaned error:', err.message);
					jsonResponse(res, 500, { error: 'Flush failed' });
				}
			})();
			return true;
		}

		if (pathname === '/api/note-media/import-url' && method === 'POST') {
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;
					const body = await readJsonBody(req);
					if (!body || typeof body !== 'object') {
						jsonResponse(res, 400, { error: 'Request body must be a JSON object' });
						return;
					}
					const imageUrl = typeof body.imageUrl === 'string' ? body.imageUrl.trim() : '';
					if (!imageUrl) {
						jsonResponse(res, 400, { error: 'imageUrl is required' });
						return;
					}
					const accessResult = await ensureMediaAccess(prisma, session, body.docId, { requireEdit: true });
					if (accessResult.error) {
						jsonResponse(res, accessResult.error.status, accessResult.error.body);
						return;
					}
					const imported = await fetchImportUrlBuffer(imageUrl);
					const image = await persistImageRecord({
						prisma,
						uploadDir,
						access: accessResult.access,
						userId: session.userId,
						sourceBuffer: imported.buffer,
						mimeType: imported.mimeType,
						fileName: imageUrl,
						sourceUrl: imageUrl,
					});
					await publishNoteMediaMetadataChangeWithRecipients(onWorkspaceMetadataChanged, accessResult.access, 'note-media-created', session.userId);
					jsonResponse(res, 201, { image: mapNoteImage(image) });
				} catch (err) {
					// detail is the real reason (e.g. "resolves to blocked address 10.0.0.5"): fine for
					// the operator's log, never for the response, which gets err.message.
					console.error('[note-media] import-url error:', err.detail || err.message);
					jsonResponse(res, 400, { error: err.message || 'Image import failed' });
				}
			})();
			return true;
		}

		if (pathname === '/api/note-media' && method === 'POST') {
			const session = requireAuth(req, res);
			if (!session) return true;

			const bb = Busboy({
				headers: req.headers,
				limits: { files: MAX_FILES_PER_UPLOAD, fileSize: MAX_SOURCE_FILE_BYTES, fields: 8 },
			});

			let docId = '';
			let clientUploadId = null;
			let fileError = null;
			const files = [];
			// Asked as soon as the note's id arrives (the app sends it first). Each picture waits for
			// the answer, paused, and is only kept in memory once it's yes. A refused one is read to
			// the end and dropped, so the answer still comes after the body, as the app expects.
			let accessCheck = null;

			bb.on('field', (name, value) => {
				if (name === 'clientUploadId') {
					clientUploadId = readClientUploadId(value);
					return;
				}
				if (name !== 'docId' || accessCheck) return;
				docId = String(value || '').trim();
				if (docId) accessCheck = ensureMediaAccess(prisma, session, docId, { requireEdit: true });
			});

			bb.on('file', (_fieldname, file, info) => {
				const mimeType = String(info.mimeType || '').toLowerCase();
				if (!mimeType.startsWith('image/')) {
					fileError = 'Unsupported file type';
					file.resume();
					return;
				}
				if (!accessCheck) {
					fileError = fileError || 'docId must come before the files';
					file.resume();
					return;
				}
				file.pause();
				void accessCheck.then((verdict) => {
					if (verdict.error) {
						file.resume();
						return;
					}
					const chunks = [];
					file.on('data', (chunk) => chunks.push(chunk));
					file.on('limit', () => {
						fileError = 'File too large';
					});
					file.on('end', () => {
						if (!fileError) {
							files.push({
								mimeType,
								fileName: String(info.filename || ''),
								buffer: Buffer.concat(chunks),
							});
						}
					});
					file.resume();
				}, () => file.resume());
			});

			bb.on('error', (err) => {
				fileError = err.message || 'Upload failed';
			});

			bb.on('finish', async () => {
				try {
					if (!docId) {
						jsonResponse(res, 400, { error: 'docId is required' });
						return;
					}
					// Before the file checks: a refused upload kept no files, and "No files uploaded"
					// would be the wrong reason.
					const accessResult = await accessCheck;
					if (accessResult.error) {
						jsonResponse(res, accessResult.error.status, accessResult.error.body);
						return;
					}
					if (fileError) {
						jsonResponse(res, fileError === 'File too large' ? 413 : 400, { error: fileError });
						return;
					}
					if (files.length === 0) {
						jsonResponse(res, 400, { error: 'No files uploaded' });
						return;
					}
					const images = [];
					let anyCreated = false;
					// The app sends one photo per request, and the id belongs to that one photo. A
					// request with several (an older or other client) has no single photo to pin
					// it to, so it's saved without one.
					const uploadId = files.length === 1 ? clientUploadId : null;
					for (const entry of files) {
						const { image, created } = await saveUploadedImage({
							prisma,
							uploadDir,
							access: accessResult.access,
							userId: session.userId,
							sourceBuffer: entry.buffer,
							mimeType: entry.mimeType,
							fileName: entry.fileName,
							clientUploadId: uploadId,
						});
						if (created) anyCreated = true;
						if (image) images.push(mapNoteImage(image));
					}
					// A repeat of an upload already saved changes nothing, so nobody needs telling.
					if (anyCreated) {
						await publishNoteMediaMetadataChangeWithRecipients(onWorkspaceMetadataChanged, accessResult.access, 'note-media-created', session.userId);
					}
					jsonResponse(res, anyCreated ? 201 : 200, { images, count: images.length });
				} catch (err) {
					console.error('[note-media] upload error:', err.message);
					jsonResponse(res, 400, { error: err.message || 'Upload failed' });
				}
			});

			req.pipe(bb);
			return true;
		}

		if (pathname === '/api/note-documents' && method === 'POST') {
			const session = requireAuth(req, res);
			if (!session) return true;

			(async () => {
				let upload = null;
				try {
					let accessCheck = null;
					upload = await receiveDocumentUpload(req, {
						uploadDir,
						admit: (fields) => {
							const id = fields.get('docId');
							if (!id) return null;
							accessCheck = accessCheck || ensureMediaAccess(prisma, session, id, { requireEdit: true });
							return accessCheck;
						},
					});
					const docId = upload.fields.get('docId') || '';
					if (!docId) {
						jsonResponse(res, 400, { error: 'docId is required' });
						return;
					}
					// Before the file checks: a refused upload kept no files, and "No files uploaded"
					// would be the wrong reason.
					const accessResult = await (accessCheck || ensureMediaAccess(prisma, session, docId, { requireEdit: true }));
					if (accessResult.error) {
						jsonResponse(res, accessResult.error.status, accessResult.error.body);
						return;
					}
					if (upload.error) {
						jsonResponse(res, upload.error === 'File too large' ? 413 : 400, { error: upload.error });
						return;
					}
					if (upload.files.length === 0) {
						jsonResponse(res, 400, { error: 'No files uploaded' });
						return;
					}
					const documents = [];
					for (const entry of upload.files) {
						const duplicate = await findDuplicateNoteDocument(prisma, docId, entry);
						if (duplicate) {
							jsonResponse(res, 409, { error: 'Document already attached', fileName: entry.fileName, documentId: duplicate.id });
							return;
						}
						const documentRecord = await persistDocumentRecord({
							prisma,
							uploadDir,
							access: accessResult.access,
							userId: session.userId,
							sourcePath: entry.tempPath,
							byteSize: entry.byteSize,
							fileName: entry.fileName,
							convertOffice: conversionQueue.enabled,
							ocrDocuments: ocrQueue.enabled,
							mimeType: entry.mimeType,
						});
						const mapped = mapNoteDocument(documentRecord);
						if (mapped) documents.push(mapped);
					}
					await publishNoteMediaMetadataChangeWithRecipients(onWorkspaceMetadataChanged, accessResult.access, 'note-documents-created', session.userId);
					conversionQueue.notify();
					thumbnailQueue.scanSoon();
					ocrQueue.scanSoon();
					jsonResponse(res, 201, { documents, count: documents.length });
				} catch (err) {
					console.error('[note-documents] upload error:', err.message);
					jsonResponse(res, 400, { error: err.message || 'Upload failed' });
				} finally {
					// Files that made it were moved out already; this clears whatever didn't.
					await upload?.cleanup();
				}
			})();
			return true;
		}

		const deleteMatch = pathname.match(/^\/api\/note-media\/([^/]+)$/);
		if (deleteMatch && method === 'DELETE') {
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;
					const imageId = decodeURIComponent(deleteMatch[1]);
					const image = await prisma.noteImage.findUnique({ where: { id: imageId } });
					if (!image || image.deletedAt) {
						jsonResponse(res, 404, { error: 'Image not found' });
						return;
					}
					const accessResult = await ensureMediaAccess(prisma, session, image.docId, { requireEdit: true });
					if (accessResult.error) {
						jsonResponse(res, accessResult.error.status, accessResult.error.body);
						return;
					}
					await prisma.noteImage.update({
						where: { id: image.id },
						data: {
							deletedAt: new Date(),
							assetStatus: 'DELETED',
						},
					});
					await Promise.allSettled([
						fs.promises.rm(path.join(uploadDir, image.originalPath), { force: true }),
						fs.promises.rm(path.join(uploadDir, image.thumbnailPath), { force: true }),
					]);
					await publishNoteMediaMetadataChangeWithRecipients(onWorkspaceMetadataChanged, accessResult.access, 'note-media-deleted', session.userId);
					jsonResponse(res, 200, { ok: true, imageId: image.id });
				} catch (err) {
					console.error('[note-media] delete error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		// Rename an image. Body: { name } without an extension; the image keeps its own. Names are
		// unique within a note, but that's checked where the choice is made (the client knows the
		// queued uploads this can't see), same as in the upload dialog.
		if (deleteMatch && method === 'PATCH') {
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;
					const imageId = decodeURIComponent(deleteMatch[1]);
					const body = await readJsonBody(req);
					const image = looksLikeUuid(imageId) ? await prisma.noteImage.findUnique({ where: { id: imageId } }) : null;
					if (!image || image.deletedAt) {
						jsonResponse(res, 404, { error: 'Image not found' });
						return;
					}
					const accessResult = await ensureMediaAccess(prisma, session, image.docId, { requireEdit: true });
					if (accessResult.error) {
						jsonResponse(res, accessResult.error.status, accessResult.error.body);
						return;
					}
					const extension = imageNameExtension(image.fileName, image.mimeType);
					const baseName = cleanAttachmentBaseName(body && body.name, extension);
					if (!baseName) {
						jsonResponse(res, 400, { error: 'A name is required' });
						return;
					}
					const updated = await prisma.noteImage.update({
						where: { id: image.id },
						data: { fileName: `${baseName}${extension}` },
					});
					await publishNoteMediaMetadataChangeWithRecipients(onWorkspaceMetadataChanged, accessResult.access, 'note-media-renamed', session.userId);
					jsonResponse(res, 200, { image: mapNoteImage(updated) });
				} catch (err) {
					console.error('[note-media] rename error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		// ── Versions (D6/D7): the history of one document, a new revision, and deleting an old one ──
		const versionsMatch = pathname.match(/^\/api\/note-documents\/([^/]+)\/versions$/);
		if (versionsMatch && method === 'GET') {
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;
					const noteDocument = await loadNoteDocumentWithVersions(prisma, decodeURIComponent(versionsMatch[1]));
					if (!noteDocument || noteDocument.deletedAt) {
						jsonResponse(res, 404, { error: 'Document not found' });
						return;
					}
					// Reading the history needs no more than being able to see the note.
					const accessResult = await ensureMediaAccess(prisma, session, noteDocument.docId, { requireEdit: false });
					if (accessResult.error) {
						jsonResponse(res, accessResult.error.status, accessResult.error.body);
						return;
					}
					res.setHeader('Cache-Control', 'no-store');
					jsonResponse(res, 200, await buildVersionListResponse(prisma, noteDocument));
				} catch (err) {
					console.error('[note-documents] version list error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		if (versionsMatch && method === 'POST') {
			const session = requireAuth(req, res);
			if (!session) return true;
			(async () => {
				let upload = null;
				try {
					// Read the body first, whatever happens next: answering a half-sent upload just
					// breaks the connection and the device retries the whole thing.
					// The checks start now, but the answer still waits for the whole body; until they
					// say yes, nothing of it is written anywhere.
					const lookup = loadNoteDocumentWithVersions(prisma, decodeURIComponent(versionsMatch[1]));
					const accessCheck = lookup.then((found) => (!found || found.deletedAt
						? { error: { status: 404, body: { error: 'Document not found' } } }
						: ensureMediaAccess(prisma, session, found.docId, { requireEdit: true })));
					upload = await receiveDocumentUpload(req, { uploadDir, maxFiles: 1, admit: () => accessCheck });
					const noteDocument = await lookup;
					const accessResult = await accessCheck;
					if (accessResult.error) {
						jsonResponse(res, accessResult.error.status, accessResult.error.body);
						return;
					}
					if (upload.error) {
						jsonResponse(res, upload.error === 'File too large' ? 413 : 400, { error: upload.error });
						return;
					}
					const entry = upload.files[0];
					if (!entry) {
						jsonResponse(res, 400, { error: 'No file uploaded' });
						return;
					}
					// The same file again isn't a revision of anything; it would just push a real version
					// closer to being aged out.
					if (isSameStoredFile(liveVersionsNewestFirst(noteDocument.versions)[0], entry)) {
						jsonResponse(res, 409, { error: 'Same as the current version', fileName: entry.fileName });
						return;
					}
					// Version numbers are never reused (latestVersionNumber only goes up), so "v3" means
					// the same file forever, even after v4 exists or v2 is deleted.
					const versionNumber = Number(noteDocument.latestVersionNumber || 0) + 1;
					await createDocumentVersion({
						prisma,
						uploadDir,
						noteDocumentId: noteDocument.id,
						versionNumber,
						userId: session.userId,
						sourcePath: entry.tempPath,
						byteSize: entry.byteSize,
						fileName: entry.fileName,
						convertOffice: conversionQueue.enabled,
						ocrDocuments: ocrQueue.enabled,
						mimeType: entry.mimeType,
					});
					await prisma.noteDocument.update({ where: { id: noteDocument.id }, data: { latestVersionNumber: versionNumber } });

					// Housekeeping, only once the new version is safely in: keep the last ten, and never
					// throw away one somebody has marked up (D6).
					const stored = await loadNoteDocumentWithVersions(prisma, noteDocument.id);
					const markedUpVersionIds = await listVersionsWithMarkup(prisma, stored.versions.map((version) => version.id));
					const pruneIds = new Set(planVersionRetention({ versions: stored.versions, markedUpVersionIds }));
					await deleteDocumentVersions(prisma, uploadDir, stored.versions.filter((version) => pruneIds.has(version.id)));

					const [listed, withLatest] = await Promise.all([
						loadNoteDocumentWithVersions(prisma, noteDocument.id).then((refreshed) => buildVersionListResponse(prisma, refreshed)),
						prisma.noteDocument.findUnique({ where: { id: noteDocument.id }, include: LATEST_DOCUMENT_VERSION_INCLUDE }),
					]);
					await publishNoteMediaMetadataChangeWithRecipients(onWorkspaceMetadataChanged, accessResult.access, 'note-documents-version-added', session.userId);
					conversionQueue.notify();
					thumbnailQueue.scanSoon();
					ocrQueue.scanSoon();
					jsonResponse(res, 201, { document: mapNoteDocument(withLatest), ...listed, prunedVersionIds: Array.from(pruneIds) });
				} catch (err) {
					console.error('[note-documents] new version error:', err.message);
					jsonResponse(res, 400, { error: err.message || 'Upload failed' });
				} finally {
					await upload?.cleanup();
				}
			})();
			return true;
		}

		const versionMatch = pathname.match(/^\/api\/note-documents\/([^/]+)\/versions\/([^/]+)$/);
		if (versionMatch && method === 'DELETE') {
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;
					const noteDocument = await loadNoteDocumentWithVersions(prisma, decodeURIComponent(versionMatch[1]));
					if (!noteDocument || noteDocument.deletedAt) {
						jsonResponse(res, 404, { error: 'Document not found' });
						return;
					}
					const accessResult = await ensureMediaAccess(prisma, session, noteDocument.docId, { requireEdit: true });
					if (accessResult.error) {
						jsonResponse(res, accessResult.error.status, accessResult.error.body);
						return;
					}
					// The newest version can't go this way: that's "remove the document from the note".
					const decision = describeVersionDeletion({ versions: noteDocument.versions, versionId: decodeURIComponent(versionMatch[2]) });
					if (!decision.ok) {
						jsonResponse(res, decision.status, { error: decision.error });
						return;
					}
					await deleteDocumentVersions(prisma, uploadDir, [decision.version]);
					const refreshed = await loadNoteDocumentWithVersions(prisma, noteDocument.id);
					await publishNoteMediaMetadataChangeWithRecipients(onWorkspaceMetadataChanged, accessResult.access, 'note-documents-version-deleted', session.userId);
					jsonResponse(res, 200, { ok: true, ...(await buildVersionListResponse(prisma, refreshed)) });
				} catch (err) {
					console.error('[note-documents] version delete error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}


		const deleteDocumentMatch = pathname.match(/^\/api\/note-documents\/([^/]+)$/);
		if (deleteDocumentMatch && method === 'DELETE') {
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;
					const documentId = decodeURIComponent(deleteDocumentMatch[1]);
					const noteDocument = await prisma.noteDocument.findUnique({
					where: { id: documentId },
					include: { versions: { where: { deletedAt: null } } },
				});
					if (!noteDocument || noteDocument.deletedAt) {
						jsonResponse(res, 404, { error: 'Document not found' });
						return;
					}
					const accessResult = await ensureMediaAccess(prisma, session, noteDocument.docId, { requireEdit: true });
					if (accessResult.error) {
						jsonResponse(res, accessResult.error.status, accessResult.error.body);
						return;
					}
					const deletedAt = new Date();
					await prisma.$transaction([
						prisma.noteDocumentVersion.updateMany({
							where: { noteDocumentId: noteDocument.id, deletedAt: null },
							data: { deletedAt },
						}),
						prisma.noteDocument.update({
							where: { id: noteDocument.id },
							data: { deletedAt },
						}),
					]);
					// Deleting the document takes every version with it. Stage 5 adds deleting a
					// single old version; this route is the "remove it from the note" button.
					await Promise.allSettled(noteDocument.versions.flatMap((version) => [
						version.originalPath,
						version.previewPath,
						version.thumbnailPath,
						version.viewPdfPath,
					].filter(Boolean).map((relativePath) => fs.promises.rm(path.join(uploadDir, relativePath), { force: true }))));
					await publishNoteMediaMetadataChangeWithRecipients(onWorkspaceMetadataChanged, accessResult.access, 'note-documents-deleted', session.userId);
					jsonResponse(res, 200, { ok: true, documentId: noteDocument.id });
				} catch (err) {
					console.error('[note-documents] delete error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		// Rename a document. Body: { name } without an extension; an empty name goes back to the
		// latest version's own file name. Only the document's displayName changes: every version
		// keeps the file name it was uploaded with (see mapNoteDocument).
		if (deleteDocumentMatch && method === 'PATCH') {
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;
					const documentId = decodeURIComponent(deleteDocumentMatch[1]);
					const body = await readJsonBody(req);
					const noteDocument = looksLikeUuid(documentId)
						? await prisma.noteDocument.findUnique({ where: { id: documentId }, include: LATEST_DOCUMENT_VERSION_INCLUDE })
						: null;
					const latest = noteDocument && noteDocument.versions && noteDocument.versions[0];
					if (!noteDocument || noteDocument.deletedAt || !latest) {
						jsonResponse(res, 404, { error: 'Document not found' });
						return;
					}
					const accessResult = await ensureMediaAccess(prisma, session, noteDocument.docId, { requireEdit: true });
					if (accessResult.error) {
						jsonResponse(res, accessResult.error.status, accessResult.error.body);
						return;
					}
					const baseName = cleanAttachmentBaseName(body && body.name, attachmentNameExtension(latest.fileName));
					const updated = await prisma.noteDocument.update({
						where: { id: noteDocument.id },
						data: { displayName: baseName || null },
						include: LATEST_DOCUMENT_VERSION_INCLUDE,
					});
					await publishNoteMediaMetadataChangeWithRecipients(onWorkspaceMetadataChanged, accessResult.access, 'note-documents-renamed', session.userId);
					jsonResponse(res, 200, { document: mapNoteDocument(updated) });
				} catch (err) {
					console.error('[note-documents] rename error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		if (pathname === '/api/document-conversion/status' && method === 'GET') {
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;
					const status = await readConverterStatus({ refresh: url.searchParams.get('refresh') === '1' });
					res.setHeader('Cache-Control', 'no-store');
					jsonResponse(res, 200, status);
				} catch (err) {
					console.error('[converter] status check error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		if (pathname === '/api/config' && method === 'GET') {
			const session = requireAuth(req, res);
			if (!session) return true;
			jsonResponse(res, 200, {
				imageCaptureMaxDimensionPx: IMAGE_CAPTURE_MAX_DIMENSION_PX,
				imageCaptureJpegQuality: IMAGE_CAPTURE_JPEG_QUALITY,
				documentUploadMaxBytes: MAX_DOCUMENT_FILE_BYTES,
				// Whether office files will get a PDF copy (Gotenberg configured). Clients use it to
				// choose between "preparing PDF" and the text view.
				documentConversion: conversionQueue.enabled,
				// Whether new encrypted workspaces can be made here (ENCRYPTED_WORKSPACES,
				// server/encryptionSwitch.js). The app only offers the switch when this is true.
				encryptedWorkspaces: isEncryptedCreationEnabled(),
				// Whether this server pushes to each kind of device (its *_NOTIFICATION_MODE and push
				// keys). Encryption's "turn on notifications" card is decided from this before it draws
				// (plan decision 65), and stays away where the server sends email or nothing.
				pushPlatforms: readPushPlatforms(),
			});
			return true;
		}

		if (pathname === '/api/search' && method === 'GET') {
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;
					const query = normalizeText(url.searchParams.get('q') || '');
					if (!query) {
						jsonResponse(res, 200, { query: '', results: [], count: 0 });
						return;
					}

					// Timed for the ?syncDiag=1 report: how much of a search's wait is this server's own
					// work, and how much of that is loading every note versus reading them.
					const searchStartedAt = performance.now();
					const { docContext, workspaceIds, sharedDocIds } = await buildAccessibleDocContext(prisma, session.userId);
					const docWhere = [];
					if (workspaceIds.length > 0) docWhere.push({ workspaceId: { in: workspaceIds } });
					if (sharedDocIds.length > 0) docWhere.push({ docId: { in: sharedDocIds } });
					if (docWhere.length === 0) {
						jsonResponse(res, 200, { query, results: [], count: 0 });
						return;
					}

					const docs = await prisma.document.findMany({
						where: { OR: docWhere },
						select: { docId: true, workspaceId: true, updatedAt: true, state: true },
						orderBy: { updatedAt: 'desc' },
					});
					const docIds = docs.map((doc) => doc.docId);
					// Run all auxiliary queries in parallel — they are independent of each
					// other and only depend on the docIds list resolved above.
					const [noteImages, noteCollaborators, noteLinks, noteDocuments, pendingInvitations] = await Promise.all([
						prisma.noteImage.findMany({
							where: {
								docId: { in: docIds },
								deletedAt: null,
								assetStatus: 'READY',
							},
							// The order the note's own lists use, and so the order the device stores them
							// in. The rows under a result come from both sides; listed the same way, they
							// stay put when the second answer lands instead of swapping places.
							orderBy: { createdAt: 'asc' },
							select: {
								id: true,
								docId: true,
								fileName: true,
								ocrText: true,
								originalPath: true,
								thumbnailPath: true,
							},
						}),
						prisma.noteCollaborator.findMany({
							where: {
								docId: { in: docIds },
								revokedAt: null,
							},
							select: {
								docId: true,
								user: {
									select: {
										name: true,
										email: true,
									},
								},
							},
						}),
						prisma.noteLink.findMany({
							where: {
								docId: { in: docIds },
								deletedAt: null,
							},
							// Same order as the note's link list (see the images above for why).
							orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
							select: {
								id: true,
								docId: true,
								originalUrl: true,
								rootDomain: true,
								hostname: true,
								siteName: true,
								title: true,
								description: true,
								mainContent: true,
								imageUrl: true,
							},
						}),
						prisma.noteDocument.findMany({
							where: {
								docId: { in: docIds },
								deletedAt: null,
							},
							// Same order as the note's document list (see the images above for why).
							orderBy: { createdAt: 'asc' },
							// The whole record, so a search hit can be opened straight from the results.
							// Search looks at the latest version only; older versions are history.
							include: LATEST_DOCUMENT_VERSION_INCLUDE,
						}),
						prisma.noteShareInvitation.findMany({
							where: {
								docId: { in: docIds },
								status: 'PENDING',
								revokedAt: null,
							},
							select: {
								docId: true,
								inviteeName: true,
								inviteeEmail: true,
							},
						}),
					]);
					const loadMs = Math.round(performance.now() - searchStartedAt);
					let decodeMs = 0;
					const imagesByDocId = new Map();
					for (const image of noteImages) {
						const next = imagesByDocId.get(image.docId) || [];
						next.push(image);
						imagesByDocId.set(image.docId, next);
					}
					const collaboratorsByDocId = new Map();
					const linksByDocId = new Map();
					const documentsByDocId = new Map();
					const collectionPathsByWorkspaceId = new Map();
					const labelNamesByWorkspaceId = new Map();
					// Decode the per-workspace metadata registries once so note-level search can
					// match human-readable collection paths and label names without extra queries.
					for (const row of docs) {
						if (!row.state) continue;
						if (row.docId === COLLECTIONS_REGISTRY_DOC_ID || String(row.docId).endsWith(`:${COLLECTIONS_REGISTRY_DOC_ID}`)) {
							collectionPathsByWorkspaceId.set(row.workspaceId, decodeCollectionRegistryState(row.state));
						}
						if (row.docId === LABELS_REGISTRY_DOC_ID || String(row.docId).endsWith(`:${LABELS_REGISTRY_DOC_ID}`)) {
							labelNamesByWorkspaceId.set(row.workspaceId, decodeLabelRegistryState(row.state));
						}
					}
					for (const collaborator of noteCollaborators) {
						const label = formatCollaboratorLabel(collaborator.user);
						if (!label) continue;
						const next = collaboratorsByDocId.get(collaborator.docId) || [];
						if (!next.includes(label)) next.push(label);
						collaboratorsByDocId.set(collaborator.docId, next);
					}
					for (const invitation of pendingInvitations) {
						const name = typeof invitation.inviteeName === 'string' ? invitation.inviteeName.trim() : '';
						const email = typeof invitation.inviteeEmail === 'string' ? invitation.inviteeEmail.trim() : '';
						const label = name && email && name.toLowerCase() !== email.toLowerCase()
							? `${name} <${email}>`
							: name || email;
						if (!label) continue;
						const next = collaboratorsByDocId.get(invitation.docId) || [];
						if (!next.includes(label)) next.push(label);
						collaboratorsByDocId.set(invitation.docId, next);
					}
					for (const link of noteLinks) {
						const next = linksByDocId.get(link.docId) || [];
						next.push(link);
						linksByDocId.set(link.docId, next);
					}
					for (const noteDocument of noteDocuments) {
						const latest = noteDocument.versions && noteDocument.versions[0];
						if (!latest) continue;
						const next = documentsByDocId.get(noteDocument.docId) || [];
						const record = mapNoteDocument(noteDocument);
						// Searched by the name it has now (a rename is how a "Scan 3" becomes findable)
						// and by the name it was uploaded with, which people remember too.
						next.push({ docId: noteDocument.docId, ...latest, fileName: record ? record.fileName : latest.fileName, originalFileName: latest.fileName, record });
						documentsByDocId.set(noteDocument.docId, next);
					}
					const normalizedQuery = query.toLowerCase();
					const results = [];
					for (const row of docs) {
						if (
							// Empty: an encrypted note (its content is in the relay; the device searches it).
							!row.state ||
							row.state.length === 0 ||
							row.docId === '__notes_registry__' ||
							row.docId.endsWith(':__notes_registry__') ||
							row.docId === COLLECTIONS_REGISTRY_DOC_ID ||
							row.docId.endsWith(`:${COLLECTIONS_REGISTRY_DOC_ID}`) ||
							row.docId === LABELS_REGISTRY_DOC_ID ||
							row.docId.endsWith(`:${LABELS_REGISTRY_DOC_ID}`)
						) continue;
						const decodeStartedAt = performance.now();
						let snapshot;
						try {
							snapshot = decodeDocumentState(row.state);
						} catch (decodeErr) {
							// One unreadable note costs that note, not the whole search.
							console.warn(`[note-media] search: could not read ${row.docId}:`, decodeErr.message);
							continue;
						} finally {
							decodeMs += performance.now() - decodeStartedAt;
						}
						if (snapshot.trashed) continue;
						const collectionPathById = collectionPathsByWorkspaceId.get(row.workspaceId) || new Map();
						const labelNamesById = labelNamesByWorkspaceId.get(row.workspaceId) || new Map();
						const collectionPath = snapshot.metadata && typeof snapshot.metadata.collectionId === 'string'
							? collectionPathById.get(String(snapshot.metadata.collectionId).trim()) || ''
							: '';
						const labelMatches = Array.isArray(snapshot.metadata && snapshot.metadata.labelIds)
							? snapshot.metadata.labelIds
								.map((labelId) => (typeof labelId === 'string' ? labelNamesById.get(labelId.trim()) || '' : ''))
								.filter((labelName) => labelName && labelName.toLowerCase().includes(normalizedQuery))
							: [];
						const imageRows = imagesByDocId.get(row.docId) || [];
						const collaboratorLabels = collaboratorsByDocId.get(row.docId) || [];
						const linkRows = linksByDocId.get(row.docId) || [];
						const documentRows = documentsByDocId.get(row.docId) || [];
						const ocrText = normalizeText(imageRows.map((image) => image.ocrText || '').join(' '));
						// The name the user gave an image in the upload dialog (defaults to
						// "image 1" etc., but the whole point of letting them rename it there
						// is so they can find it again by that name) — kept separate from OCR
						// text so a filename match doesn't show a misleading "OCR" badge.
						const imageNameText = normalizeText(imageRows.map((image) => image.fileName || '').join(' '));
						const linkText = normalizeText(linkRows.map((link) => [
							link.originalUrl,
							link.rootDomain,
							link.hostname,
							link.siteName,
							link.title,
							link.description,
							link.mainContent,
						].filter(Boolean).join(' ')).join(' '));
						const documentText = normalizeText(documentRows.map((document) => [document.fileName, document.originalFileName, document.fileExtension, document.ocrText].filter(Boolean).join(' ')).join(' '));
						const noteMatch = snapshot.plainText.toLowerCase().includes(normalizedQuery);
						const ocrMatch = ocrText.toLowerCase().includes(normalizedQuery);
						const imageNameMatch = imageNameText.toLowerCase().includes(normalizedQuery);
						const collaboratorMatches = collaboratorLabels.filter((label) => label.toLowerCase().includes(normalizedQuery));
						const collaboratorMatch = collaboratorMatches.length > 0;
						const linkMatch = linkText.toLowerCase().includes(normalizedQuery);
						const documentMatch = documentText.toLowerCase().includes(normalizedQuery);
						const collectionMatch = collectionPath.toLowerCase().includes(normalizedQuery);
						const labelMatch = labelMatches.length > 0;
						if (!noteMatch && !ocrMatch && !imageNameMatch && !collaboratorMatch && !linkMatch && !documentMatch && !collectionMatch && !labelMatch) continue;
						const context = docContext.get(row.docId) || docContext.get(`workspace:${row.workspaceId}`) || {
							kind: 'workspace',
							label: 'Workspace',
							workspaceId: row.workspaceId,
							openWorkspaceId: row.workspaceId,
							openNoteId: null,
							folderName: null,
							canEdit: true,
						};
						const noteId = context.noteId || (String(row.docId).includes(':') ? String(row.docId).split(':').slice(1).join(':') : row.docId);
						const matchKinds = [];
						if (noteMatch) matchKinds.push('note');
						if (ocrMatch) matchKinds.push('ocr');
						if (imageNameMatch) matchKinds.push('imageName');
						if (collaboratorMatch) matchKinds.push('collaborator');
						if (linkMatch) matchKinds.push('link');
						if (documentMatch) matchKinds.push('document');
						if (collectionMatch) matchKinds.push('collection');
						if (labelMatch) matchKinds.push('label');
						// What the note itself says, with no match centring — used when the thing that
						// matched was something other than the note's own text. An attachment's row
						// already shows its matching text in full, and showing it up here too printed
						// the same sentence twice in two slightly different crops, which read as the
						// two rows having matched different things. An empty query is how
						// buildSearchSnippet is asked for a plain opening preview.
						const noteOwnPreview = buildSearchSnippet(snapshot.plainText, '');
						results.push({
							docId: row.docId,
							noteId,
							title: snapshot.title || '(untitled)',
							archived: snapshot.archived,
							// buildNoteSnapshot has always worked this out; it just never left the server.
							// The search filter chips need it to offer "drawings only" and friends.
							type: snapshot.type || 'text',
							group: {
								kind: context.kind,
								label: context.label,
								workspaceId: context.workspaceId,
							},
							matchKinds,
							collaboratorMatches: collaboratorMatches.slice(0, 3),
							collectionMatches: collectionMatch ? [collectionPath] : [],
							labelMatches: labelMatches.slice(0, 4),
							// The note's own text, always: centred on the match when the note itself
							// matched, its plain opening otherwise. A picture's OCR text, a link's page or
							// a label's name each have their own row or chip, and borrowing them here put
							// words on the card the note doesn't contain. The search card shows this only
							// when 'note' matched; the share-to picker uses it as the note's preview.
							snippet: noteMatch ? buildSearchSnippet(snapshot.plainText, query) : noteOwnPreview,
							// What actually matched, so the result can open the document, image or link
							// itself instead of only the note it hangs off.
							...buildSearchAttachmentMatches({ query, imageRows, documentRows, linkRows, toPublicPath: toPublicUploadPath }),
							imageCount: imageRows.length,
							thumbnailUrl: imageRows[0]
								? toPublicUploadPath(imageRows[0].thumbnailPath)
								: documentRows[0]
									? toPublicUploadPath(documentRows[0].thumbnailPath)
									: (linkRows[0]?.imageUrl || null),
							updatedAt: row.updatedAt.toISOString(),
							openWorkspaceId: context.openWorkspaceId || context.workspaceId || null,
							openNoteId: context.openNoteId || noteId,
							folderName: context.folderName || null,
							canEdit: context.canEdit !== false,
						});
					}
					jsonResponse(res, 200, {
						query,
						results,
						count: results.length,
						timing: { documents: docs.length, loadMs, decodeMs: Math.round(decodeMs), totalMs: Math.round(performance.now() - searchStartedAt) },
					});
				} catch (err) {
					console.error('[note-media] search error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		return false;
	};
	// Started by server.js once the database is ready, and stopped on shutdown.
	handleRequest.startBackgroundWork = () => Promise.all([conversionQueue.start(), thumbnailQueue.start(), ocrQueue.start()]);
	handleRequest.stop = () => {
		conversionQueue.stop();
		thumbnailQueue.stop();
		ocrQueue.stop();
	};
	return handleRequest;
}

module.exports = {
	createNoteMediaRouter,
	// Exported for tests. It carries a security property - no recipient list means the event is
	// broadcast to every connected client - and that deserves assertions of its own rather than
	// being reachable only through a full router with a database behind it.
	publishNoteMediaMetadataChange,
	// Exported for tests: nothing is written for a note in an encrypted workspace.
	ensureMediaAccess,
	// Exported for tests: who may write to which note, as search reports it (canEdit).
	buildAccessibleDocContext,
	// Exported for tests: an encrypted workspace's empty registries name nothing and fail nothing.
	decodeCollectionRegistryState,
	decodeLabelRegistryState,
	// Exported for tests: an upload nobody may make is never written to disk.
	receiveDocumentUpload,
	// Exported for tests: the same photo sent twice is saved once.
	saveUploadedImage,
	readClientUploadId,
};