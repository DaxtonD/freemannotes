'use strict';

// A made-up server for import tests: the real import code on top of a database that's a Map.

const Y = require('yjs');
const { createRoomWriter } = require('../../server/roomWriter.js');

const ME = 'user-me';
const WS = 'ws-1';

function makeWorld() {
	const rows = new Map();
	const live = new Map();
	const hooks = { beforeSave: null };
	const prisma = {
		document: {
			findUnique: async ({ where }) => rows.get(where.docId) ?? null,
			findMany: async ({ where, take }) => [...rows.values()]
				.filter((row) => (where.docId.in ? where.docId.in.includes(row.docId) : row.workspaceId === where.workspaceId && row.docId > where.docId.gt))
				.sort((a, b) => (a.docId < b.docId ? -1 : 1)).slice(0, take ?? Infinity),
			updateMany: async ({ where, data }) => {
				hooks.beforeSave?.(where.docId);
				const row = rows.get(where.docId);
				if (!row || !Buffer.from(row.stateVector).equals(Buffer.from(where.stateVector))) return { count: 0 };
				rows.set(where.docId, { ...row, ...data });
				return { count: 1 };
			},
			create: async ({ data }) => {
				if (rows.has(data.docId)) throw Object.assign(new Error('exists'), { code: 'P2002' });
				rows.set(data.docId, { ...data });
			},
		},
	};
	const persistence = {
		readLiveDocState: (id) => (live.has(id) ? Y.encodeStateAsUpdate(live.get(id)) : null),
		applyExternalUpdate: (id, update) => { if (!live.has(id)) return false; Y.applyUpdate(live.get(id), update); return true; },
		recordReferences: async () => undefined,
	};
	const imports = new Map();
	const items = [];
	const records = {
		read: async (id) => (imports.has(id) ? { ...imports.get(id) } : null),
		create: async ({ id, ...rest }) => { if (!imports.has(id)) imports.set(id, { id, ...rest, createdLabelIds: [], createdCollectionIds: [], undoneCount: 0, undoneAt: null, createdAt: new Date() }); },
		addCreated: async (id, made) => { const row = imports.get(id); row.createdLabelIds = [...row.createdLabelIds, ...made.labelIds]; row.createdCollectionIds = [...row.createdCollectionIds, ...made.collectionIds]; },
		addItem: async (item) => { if (!items.some((x) => x.importId === item.importId && x.docId === item.docId)) items.push({ ...item }); },
		findBySource: async (workspaceId, keys) => items.filter((item) => imports.get(item.importId).workspaceId === workspaceId && keys.includes(item.sourceKey)),
		markFilesQueued: async (_userId, docIds) => { for (const item of items) if (docIds.includes(item.docId)) item.filesPending = false; },
		listForUser: async () => [...imports.values()].map((row) => ({ ...row, workspaceName: 'Home', noteCount: items.filter((item) => item.importId === row.id).length })),
		takeItems: async (id, limit) => items.filter((item) => item.importId === id).slice(0, limit).map((item) => item.docId),
		countItems: async (id) => items.filter((item) => item.importId === id).length,
		finishItem: async (id, docId) => { items.splice(items.findIndex((item) => item.importId === id && item.docId === docId), 1); imports.get(id).undoneCount += 1; },
		markUndone: async (id) => { imports.get(id).undoneAt = new Date(); },
	};
	const writer = createRoomWriter({ prisma, persistence });
	const context = (body) => ({ prisma, persistence, records, writer, userId: ME, body });
	const read = (id) => { const doc = new Y.Doc(); Y.applyUpdate(doc, new Uint8Array(rows.get(id).state)); return doc; };
	const save = (id, doc) => rows.set(id, { docId: id, workspaceId: WS, state: Buffer.from(Y.encodeStateAsUpdate(doc)), stateVector: Buffer.from(Y.encodeStateVector(doc)) });
	return { rows, live, hooks, items, imports, writer, context, read, save };
}

module.exports = { ME, WS, makeWorld };
