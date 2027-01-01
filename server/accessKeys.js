'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Access keys: letting a program read and write ONE workspace's notes as you.
//
// The first use is Claude keeping test checklists in its owner's app, but nothing here is about
// Claude. A key belongs to the account that made it, in Preferences, and does what that account
// could do in that one workspace, minus everything that isn't reading or writing a note: no
// trashing, sharing, labels or workspace changes (server/accessKeyNotes.js says exactly what).
//
// What keeps a key from being worse than a password:
//   - It's shown once and only its SHA-256 hash is kept, so a copy of the database can't be used.
//     A hash is enough here: a key is 32 random bytes, so there is nothing to guess or look up.
//   - Making one needs the password, so somebody who has only borrowed a signed-in browser can't
//     leave themselves a way back in.
//   - It's checked again on every request: switched off, account turned off, signed out
//     everywhere (a password reset, "Sign out other devices"), or no longer an editor of that
//     workspace, and it stops working that same request.
//   - It's only accepted by the /api/key/ routes, never as a sign-in.
// ─────────────────────────────────────────────────────────────────────────────

const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { whySessionEnded } = require('./sessionState');
const { findLiveWorkspaceMembership } = require('./workspaceAccess');
const { canEditWorkspaceContent, normalizeWorkspaceRole } = require('./workspaceRoles');

const KEY_START = 'fnk_';
const KEY_PATTERN = /^fnk_[A-Za-z0-9_-]{43}$/;
const VISIBLE_CHARS = 6;
const MAX_ACTIVE_KEYS = 10;
const MAX_NAME_LENGTH = 80;
const MAX_LISTED = 50;
// Writing "last used" on every request would be a database write per note read. A minute is
// plenty to tell "in use right now" from "not touched for a week".
const LAST_USED_EVERY_MS = 60_000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class AccessKeyError extends Error {
	/**
	 * @param {number} status
	 * @param {string} code - for the app and the script to act on
	 * @param {string} message - for a person: what happened and what to do
	 */
	constructor(status, code, message) {
		super(message);
		this.status = status;
		this.code = code;
	}
}

// What a program is told when its key stops working. Each says why and what to do about it,
// because the person reading it is usually not the one who switched the key off.
const REFUSALS = {
	KEY_MISSING: [401, 'This needs an access key, sent as "Authorization: Bearer fnk_...". Make one in Preferences.'],
	KEY_UNKNOWN: [401, 'That is not a key this server knows. Check the key file, or make a new key in Preferences.'],
	KEY_REVOKED: [401, 'This key was switched off in Preferences. Make a new one there if it is still needed.'],
	KEY_SIGNED_OUT: [401, 'This key stopped working when its account was signed out everywhere (a password change or reset, or "Sign out other devices"). Make a new one in Preferences.'],
	ACCOUNT_DISABLED: [401, 'The account this key belongs to has been turned off.'],
	KEY_NO_ACCESS: [403, 'The account this key belongs to can no longer edit that workspace, so the key cannot be used. Ask the workspace owner, or make a key for another workspace.'],
};

function refuse(code) {
	const [status, message] = REFUSALS[code];
	return new AccessKeyError(status, code, message);
}

const hashKey = (key) => crypto.createHash('sha256').update(String(key)).digest('hex');

function makeKey() {
	const key = `${KEY_START}${crypto.randomBytes(32).toString('base64url')}`;
	return { key, prefix: key.slice(KEY_START.length, KEY_START.length + VISIBLE_CHARS), keyHash: hashKey(key) };
}

/**
 * The key a request carries: null when it carries none, '' when it carries something that isn't
 * shaped like one (refused without a database lookup).
 */
function readKeyFromRequest(req) {
	const match = String(req.headers?.authorization || '').match(/^Bearer[ \t]+(\S+)[ \t]*$/i);
	if (!match) return null;
	return KEY_PATTERN.test(match[1]) ? match[1] : '';
}

/**
 * Who may act with this key, and where. Throws AccessKeyError when the key may not be used.
 * @returns {Promise<{ keyId: string, prefix: string, userId: string, workspaceId: string }>}
 */
async function authenticateKey(prisma, key, { now = Date.now } = {}) {
	if (key == null) throw refuse('KEY_MISSING');
	if (!key) throw refuse('KEY_UNKNOWN');
	const row = await prisma.accessKey.findUnique({ where: { keyHash: hashKey(key) } });
	if (!row) throw refuse('KEY_UNKNOWN');
	if (row.revokedAt) throw refuse(row.revokedReason === 'REVOKED' || !row.revokedReason ? 'KEY_REVOKED' : 'KEY_SIGNED_OUT');
	// The same check a sign-in cookie gets, with the key's birth as the cookie's. Keys are also
	// marked switched off when sessions end (revokeAllKeys), which is what the Preferences list
	// shows; this catches one whose marking failed or hasn't happened yet.
	const ended = await whySessionEnded(prisma, { userId: row.userId, issuedAt: Math.floor(row.createdAt.getTime() / 1000) });
	if (ended === 'ACCOUNT_GONE') throw refuse('KEY_UNKNOWN');
	if (ended === 'ACCOUNT_DISABLED') throw refuse('ACCOUNT_DISABLED');
	if (ended) throw refuse('KEY_SIGNED_OUT');
	if (!(await canEdit(prisma, row.userId, row.workspaceId))) throw refuse('KEY_NO_ACCESS');
	if (!row.lastUsedAt || now() - row.lastUsedAt.getTime() >= LAST_USED_EVERY_MS) {
		// Not worth failing a request over.
		await prisma.accessKey.update({ where: { id: row.id }, data: { lastUsedAt: new Date(now()) } }).catch(() => undefined);
	}
	return { keyId: row.id, prefix: row.prefix, userId: row.userId, workspaceId: row.workspaceId };
}

async function canEdit(prisma, userId, workspaceId) {
	const member = await findLiveWorkspaceMembership(prisma, userId, workspaceId, { role: true });
	return Boolean(member) && canEditWorkspaceContent(normalizeWorkspaceRole(member.role, 'VIEWER'));
}

/** What the app needs to name a workspace the way it does everywhere else (src/core/workspaceDisplay.ts). */
const describeWorkspace = (workspace) => (workspace && !workspace.deletedAt
	? { name: workspace.name, ownerUserId: workspace.ownerUserId ?? null, systemKind: workspace.systemKind ?? null }
	: null);

function describeKey(row, status) {
	return {
		id: row.id,
		name: row.name,
		prefix: row.prefix,
		workspaceId: row.workspaceId,
		// Null once the workspace is deleted.
		workspace: describeWorkspace(row.workspace),
		createdAt: row.createdAt.toISOString(),
		lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
		revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
		revokedReason: row.revokedReason ?? null,
		// active, revoked (see revokedReason), or no-access: not switched off, but its account can't
		// edit the workspace any more, so it's refused. Said here so nobody has to guess.
		status,
	};
}

const WORKSPACE_FIELDS = { name: true, ownerUserId: true, systemKind: true, deletedAt: true, encrypted: true };
const WITH_WORKSPACE = { workspace: { select: WORKSPACE_FIELDS } };
const EDITOR_ROLES = ['OWNER', 'ADMIN', 'EDITOR'];

/**
 * The workspaces this person could make a key for: ones they can edit, and not "Shared with me",
 * which holds other people's notes rather than notes of its own.
 */
async function editableWorkspaces(prisma, userId) {
	const memberships = await prisma.workspaceMember.findMany({
		where: { userId, role: { in: EDITOR_ROLES }, workspace: { is: { deletedAt: null } } },
		select: { workspaceId: true, workspace: { select: WORKSPACE_FIELDS } },
	});
	return memberships.filter((membership) => membership.workspace && membership.workspace.systemKind !== 'SHARED_WITH_ME');
}

/**
 * The workspaces a key can be made for. Not an encrypted one (encrypted-workspaces-plan.md, decision
 * 8): the server can't read its notes, so a key, which works through the server, couldn't either.
 */
async function listKeyWorkspaces(prisma, userId) {
	const workspaces = (await editableWorkspaces(prisma, userId))
		.filter((membership) => membership.workspace.encrypted !== true)
		.map((membership) => ({ id: membership.workspaceId, ...describeWorkspace(membership.workspace), ownedByYou: membership.workspace.ownerUserId === userId }));
	// Names are unique per owner, so this list can hold your "Family" and someone else's. The app
	// tells those apart by owner, which it can only do with the owner's name (members already see it
	// in the workspace list).
	const ownerIds = [...new Set(workspaces.filter((workspace) => !workspace.ownedByYou && workspace.ownerUserId).map((workspace) => workspace.ownerUserId))];
	if (ownerIds.length === 0) return workspaces;
	const owners = await prisma.user.findMany({ where: { id: { in: ownerIds } }, select: { id: true, name: true } });
	const ownerNames = new Map(owners.map((owner) => [owner.id, owner.name ?? null]));
	return workspaces.map((workspace) => (workspace.ownedByYou ? workspace : { ...workspace, ownerName: ownerNames.get(workspace.ownerUserId) ?? null }));
}

/** This person's keys, newest first: the working ones, and the ones that stopped, with why. */
async function listKeys(prisma, userId) {
	const rows = await prisma.accessKey.findMany({
		where: { userId },
		include: WITH_WORKSPACE,
		orderBy: { createdAt: 'desc' },
		take: MAX_LISTED,
	});
	return Promise.all(rows.map(async (row) => {
		if (row.revokedAt) return describeKey(row, 'revoked');
		return describeKey(row, (await canEdit(prisma, row.userId, row.workspaceId)) ? 'active' : 'no-access');
	}));
}

/**
 * Makes a key, after checking the password. The caller must rate-limit this per person: it's a
 * password check.
 * @returns {Promise<{ key: string, accessKey: ReturnType<typeof describeKey> }>} - `key` is shown once.
 */
async function createKey(prisma, { userId, workspaceId, name, password }) {
	const cleanName = String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH);
	if (!cleanName) throw new AccessKeyError(400, 'NAME_REQUIRED', 'Give the key a name, so you can tell it apart later.');
	if (!UUID_PATTERN.test(String(workspaceId ?? ''))) throw new AccessKeyError(400, 'WORKSPACE_REQUIRED', 'Pick the workspace the key is for.');
	const user = await prisma.user.findUnique({ where: { id: userId }, select: { passwordHash: true, disabled: true } });
	if (!user || user.disabled) throw refuse('ACCOUNT_DISABLED');
	if (typeof password !== 'string' || !password || !(await bcrypt.compare(password, user.passwordHash))) {
		throw new AccessKeyError(403, 'PASSWORD_WRONG', 'That password is not right. A key can only be made with the account password.');
	}
	const target = (await editableWorkspaces(prisma, userId)).find((membership) => membership.workspaceId === workspaceId);
	if (!target) {
		throw new AccessKeyError(403, 'CANNOT_EDIT_WORKSPACE', 'You can only make a key for a workspace you can edit.');
	}
	if (target.workspace.encrypted === true) {
		throw new AccessKeyError(409, 'WORKSPACE_ENCRYPTED', "Keys can't be made for an encrypted workspace: the server can't read its notes, so a key couldn't either.");
	}
	const active = await prisma.accessKey.count({ where: { userId, revokedAt: null } });
	if (active >= MAX_ACTIVE_KEYS) {
		throw new AccessKeyError(409, 'TOO_MANY_KEYS', `You already have ${MAX_ACTIVE_KEYS} keys. Switch one off before making another.`);
	}
	const made = makeKey();
	const row = await prisma.accessKey.create({
		data: { userId, workspaceId, name: cleanName, prefix: made.prefix, keyHash: made.keyHash },
		include: WITH_WORKSPACE,
	});
	return { key: made.key, accessKey: describeKey(row, 'active') };
}

/** Switches off one of this person's own keys. Somebody else's, or none, is "no such key". */
async function revokeKey(prisma, userId, keyId) {
	if (!UUID_PATTERN.test(String(keyId ?? ''))) throw new AccessKeyError(404, 'KEY_NOT_FOUND', 'No such key.');
	await prisma.accessKey.updateMany({
		where: { id: keyId, userId, revokedAt: null },
		data: { revokedAt: new Date(), revokedReason: 'REVOKED' },
	});
	const row = await prisma.accessKey.findFirst({ where: { id: keyId, userId }, include: WITH_WORKSPACE });
	if (!row) throw new AccessKeyError(404, 'KEY_NOT_FOUND', 'No such key.');
	return describeKey(row, 'revoked');
}

/** Every working key of this account stops, with the reason its sign-ins ended. */
async function revokeAllKeys(prisma, userId, reason) {
	const { count } = await prisma.accessKey.updateMany({
		where: { userId, revokedAt: null },
		data: { revokedAt: new Date(), revokedReason: String(reason || 'SIGNED_OUT_ELSEWHERE') },
	});
	return count;
}

module.exports = {
	AccessKeyError,
	MAX_ACTIVE_KEYS,
	authenticateKey,
	createKey,
	hashKey,
	listKeyWorkspaces,
	listKeys,
	makeKey,
	readKeyFromRequest,
	revokeAllKeys,
	revokeKey,
};
