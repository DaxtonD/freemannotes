'use strict';

// A made-up server for access-key tests: the real key, note and router code on a database that's a
// handful of Maps. Ids are real UUIDs because the code checks them.

const { randomUUID } = require('node:crypto');
const bcrypt = require('bcryptjs');
const Y = require('yjs');
const { createRoomWriter } = require('../../server/roomWriter.js');
const { forgetSessionState } = require('../../server/sessionState.js');
const { invalidateMembershipCache } = require('../../server/workspaceAccess.js');

const PASSWORD = 'correct horse battery staple';
// Cheap on purpose: bcrypt's real cost is for passwords people pick, not for tests.
const PASSWORD_HASH = bcrypt.hashSync(PASSWORD, 4);

const pick = (row, select) => {
	if (!row || !select) return row;
	return Object.fromEntries(Object.keys(select).filter((key) => select[key]).map((key) => [key, row[key]]));
};

function makeAccessKeyWorld() {
	const users = new Map();
	const workspaces = new Map();
	const members = [];
	const documents = new Map();
	const images = new Map();
	const noteDocuments = [];
	const accessKeys = new Map();
	const live = new Map();

	const withWorkspace = (row, include) => (include?.workspace ? { ...row, workspace: pick(workspaces.get(row.workspaceId), include.workspace.select) } : row);
	const keyMatches = (row, where) => Object.entries(where).every(([field, value]) => {
		if (value === null) return row[field] == null;
		return row[field] === value;
	});

	const prisma = {
		user: {
			findUnique: async ({ where, select }) => pick(users.get(where.id) ?? null, select),
			findMany: async ({ where, select }) => (where.id?.in ?? []).map((id) => users.get(id)).filter(Boolean).map((user) => pick(user, select)),
		},
		// Every write path asks whether the workspace is encrypted (server/encryptedWorkspaces.js).
		workspace: {
			findUnique: async ({ where, select }) => {
				const row = workspaces.get(where.id);
				return row ? pick({ encrypted: false, ...row }, select) : null;
			},
		},
		workspaceMember: {
			findFirst: async ({ where, select }) => {
				const member = members.find((row) => row.userId === where.userId && row.workspaceId === where.workspaceId);
				if (!member) return null;
				if (where.workspace?.is?.deletedAt === null && workspaces.get(member.workspaceId)?.deletedAt) return null;
				return pick(member, select);
			},
			findMany: async ({ where, select }) => members
				.filter((row) => row.userId === where.userId && (!where.role?.in || where.role.in.includes(row.role)))
				.filter((row) => !(where.workspace?.is?.deletedAt === null && workspaces.get(row.workspaceId)?.deletedAt))
				.map((row) => ({ ...pick(row, { workspaceId: true }), workspace: pick(workspaces.get(row.workspaceId), select.workspace.select) })),
		},
		document: {
			findUnique: async ({ where }) => documents.get(where.docId) ?? null,
			findMany: async ({ where }) => [...documents.values()].filter((row) => where.docId.in.includes(row.docId)),
			updateMany: async ({ where, data }) => {
				const row = documents.get(where.docId);
				if (!row || !Buffer.from(row.stateVector).equals(Buffer.from(where.stateVector))) return { count: 0 };
				documents.set(where.docId, { ...row, ...data });
				return { count: 1 };
			},
			create: async ({ data }) => {
				if (documents.has(data.docId)) throw Object.assign(new Error('exists'), { code: 'P2002' });
				documents.set(data.docId, { ...data });
				return data;
			},
		},
		noteImage: {
			findMany: async ({ where }) => [...images.values()].filter((row) => (where.docId.in ? where.docId.in.includes(row.docId) : row.docId === where.docId) && row.deletedAt == null),
			findUnique: async ({ where }) => images.get(where.id) ?? null,
		},
		noteDocument: {
			findMany: async ({ where }) => noteDocuments.filter((row) => row.docId === where.docId && row.deletedAt == null),
		},
		accessKey: {
			findUnique: async ({ where }) => [...accessKeys.values()].find((row) => row.keyHash === where.keyHash) ?? null,
			findFirst: async ({ where, include }) => {
				const row = [...accessKeys.values()].find((candidate) => keyMatches(candidate, where));
				return row ? withWorkspace(row, include) : null;
			},
			findMany: async ({ where, include, take }) => [...accessKeys.values()]
				.filter((row) => row.userId === where.userId)
				.sort((a, b) => b.createdAt - a.createdAt)
				.slice(0, take ?? Infinity)
				.map((row) => withWorkspace(row, include)),
			count: async ({ where }) => [...accessKeys.values()].filter((row) => keyMatches(row, where)).length,
			create: async ({ data, include }) => {
				const row = { id: randomUUID(), createdAt: new Date(), lastUsedAt: null, revokedAt: null, revokedReason: null, ...data };
				accessKeys.set(row.id, row);
				return withWorkspace(row, include);
			},
			update: async ({ where, data }) => {
				const row = accessKeys.get(where.id);
				Object.assign(row, data);
				return row;
			},
			updateMany: async ({ where, data }) => {
				let count = 0;
				for (const row of accessKeys.values()) {
					if (!keyMatches(row, where)) continue;
					Object.assign(row, data);
					count += 1;
				}
				return { count };
			},
		},
	};

	const persistence = {
		readLiveDocState: (id) => (live.has(id) ? Y.encodeStateAsUpdate(live.get(id)) : null),
		applyExternalUpdate: (id, update) => {
			if (!live.has(id)) return false;
			Y.applyUpdate(live.get(id), update);
			return true;
		},
		recordReferences: async () => undefined,
		writeDocToCache: async () => undefined,
	};
	const writer = createRoomWriter({ prisma, persistence });

	function addUser(fields = {}) {
		const user = { id: randomUUID(), passwordHash: PASSWORD_HASH, disabled: false, sessionsValidAfter: null, sessionsEndedReason: null, role: 'USER', ...fields };
		users.set(user.id, user);
		return user;
	}
	function addWorkspace(fields = {}) {
		const workspace = { id: randomUUID(), name: `Workspace ${workspaces.size + 1}`, ownerUserId: null, systemKind: null, deletedAt: null, ...fields };
		workspaces.set(workspace.id, workspace);
		return workspace;
	}
	function addMember(userId, workspaceId, role = 'EDITOR') {
		members.push({ userId, workspaceId, role });
		invalidateMembershipCache(userId, workspaceId);
	}
	function setRole(userId, workspaceId, role) {
		const at = members.findIndex((row) => row.userId === userId && row.workspaceId === workspaceId);
		if (role) members[at].role = role;
		else members.splice(at, 1);
		invalidateMembershipCache(userId, workspaceId);
	}
	function changeUser(userId, fields) {
		Object.assign(users.get(userId), fields);
		forgetSessionState(userId);
	}
	function saveDoc(docId, doc) {
		const workspaceId = docId.slice(0, docId.indexOf(':'));
		documents.set(docId, { docId, workspaceId, state: Buffer.from(Y.encodeStateAsUpdate(doc)), stateVector: Buffer.from(Y.encodeStateVector(doc)) });
	}
	function readDoc(docId) {
		const doc = new Y.Doc();
		Y.applyUpdate(doc, new Uint8Array(documents.get(docId).state));
		return doc;
	}
	/** A note somebody made in the app, already in the workspace's grid. */
	function addNote(workspaceId, noteId, build) {
		const doc = new Y.Doc();
		build(doc);
		saveDoc(`${workspaceId}:${noteId}`, doc);
		const registryId = `${workspaceId}:__notes_registry__`;
		const registry = documents.has(registryId) ? readDoc(registryId) : new Y.Doc();
		registry.getArray('noteOrder').push([noteId]);
		saveDoc(registryId, registry);
		return doc;
	}
	function order(workspaceId) {
		return readDoc(`${workspaceId}:__notes_registry__`).getArray('noteOrder').toArray().map(String);
	}

	return {
		prisma, persistence, writer, users, workspaces, members, documents, images, noteDocuments, accessKeys, live,
		addUser, addWorkspace, addMember, setRole, changeUser, saveDoc, readDoc, addNote, order,
	};
}

module.exports = { PASSWORD, makeAccessKeyWorld };
