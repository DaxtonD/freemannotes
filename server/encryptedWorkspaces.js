'use strict';

// Which workspaces are end-to-end encrypted, for every server path that must not read or write their
// notes (encrypted-workspaces-plan.md, section 1).
//
// The server can't read those notes at all: their content lives encrypted in encrypted_room, and each
// one's document row is an empty anchor. Code that decodes a note's Yjs state would see "empty" there,
// and some of it would act on that (the orphan audit would call every note an orphan and offer to
// delete them). So each such path asks here first and refuses, saying why. A database trigger also
// refuses plaintext in an encrypted workspace's document rows, as a backstop for a path nobody
// guarded; tests/encrypted-content-readers.test.js is what stops that from being needed.
//
// Whether a workspace is encrypted is decided when it's made and never changes (another trigger
// refuses), so answers are remembered for the life of the process. Only answers about workspaces
// that exist are remembered: one that doesn't exist yet isn't filed as "plain".

// Every id is brought to its standard spelling first (server/canonicalUuid.js): Prisma finds the same
// workspace for a capitalised or unhyphenated id, so a test that only recognised the standard one
// would wave the others through (found by the phase 2 security review). This way it fails closed.
const { canonicalUuid } = require('./canonicalUuid');

/** workspaceId (standard spelling) -> encrypted? */
const known = new Map();

class EncryptedWorkspaceError extends Error {
	/**
	 * @param {string} workspaceId
	 * @param {string} action what the server was asked to do, finishing "the server can't ..."
	 */
	constructor(workspaceId, action) {
		super(`This workspace is end-to-end encrypted, so the server can't ${action}.`);
		this.name = 'EncryptedWorkspaceError';
		this.code = 'WORKSPACE_ENCRYPTED';
		this.status = 409;
		this.workspaceId = workspaceId;
	}
}

/**
 * The workspace a room belongs to, from its name (`<workspaceId>:<noteId>`). Null for anything else,
 * markup rooms included: those belong to a document version, and their workspace is the note's.
 */
function roomWorkspaceId(docName) {
	const name = String(docName || '');
	const separator = name.indexOf(':');
	if (separator <= 0) return null;
	return canonicalUuid(name.slice(0, separator));
}

/** @param {import('@prisma/client').PrismaClient} prisma */
async function isWorkspaceEncrypted(prisma, workspaceId) {
	const id = canonicalUuid(workspaceId);
	// Not a UUID in any spelling, so no workspace row can match it either.
	if (!id) return false;
	if (known.has(id)) return known.get(id);
	const row = await prisma.workspace.findUnique({ where: { id }, select: { encrypted: true } });
	if (!row) return false;
	const encrypted = row.encrypted === true;
	known.set(id, encrypted);
	return encrypted;
}

/**
 * Whether Start over locked this workspace (server/e2eeStartOver.js, plan decision 63): its keys wait
 * for the old recovery phrase, and nothing in it changes meanwhile. Asked fresh every time, unlike
 * isWorkspaceEncrypted: it changes when the person starts over or finds the old phrase.
 */
async function isWorkspaceLocked(prisma, workspaceId) {
	const id = canonicalUuid(workspaceId);
	if (!id) return false;
	const row = await prisma.workspace.findUnique({ where: { id }, select: { e2eeLockedArchiveId: true } });
	return Boolean(row && row.e2eeLockedArchiveId);
}

async function isRoomEncrypted(prisma, docName) {
	const workspaceId = roomWorkspaceId(docName);
	return workspaceId ? isWorkspaceEncrypted(prisma, workspaceId) : false;
}

/** Throws EncryptedWorkspaceError if it is. `action` finishes the sentence "the server can't ...". */
async function assertWorkspaceNotEncrypted(prisma, workspaceId, action) {
	if (await isWorkspaceEncrypted(prisma, workspaceId)) throw new EncryptedWorkspaceError(String(workspaceId), action);
}

async function assertRoomNotEncrypted(prisma, docName, action) {
	const workspaceId = roomWorkspaceId(docName);
	if (workspaceId) await assertWorkspaceNotEncrypted(prisma, workspaceId, action);
}

/** The JSON body a route answers with (status 409), so the app can show the sentence as it is. */
function encryptedWorkspaceResponse(error) {
	return { error: error.message, code: error.code };
}

/** For tests: forget everything learned so far. */
function forgetEncryptedWorkspaces() {
	known.clear();
}

module.exports = {
	EncryptedWorkspaceError,
	assertRoomNotEncrypted,
	assertWorkspaceNotEncrypted,
	encryptedWorkspaceResponse,
	forgetEncryptedWorkspaces,
	isRoomEncrypted,
	isWorkspaceEncrypted,
	isWorkspaceLocked,
	roomWorkspaceId,
};
