'use strict';

// A small stand-in for the Prisma calls the encrypted-workspaces server code makes: the key tables
// (identity, devices, wrapped workspace keys) and the check between devices (sessions, messages).
// Unique keys throw P2002 as Prisma does, column defaults are filled in, and a session's messages go
// with it as the foreign key's ON DELETE CASCADE does. tests/e2ee-pairing-postgres.test.js covers what
// a stand-in can't.


function matches(row, where) {
	for (const [key, condition] of Object.entries(where || {})) {
		const value = row[key];
		if (condition !== null && typeof condition === 'object' && !(condition instanceof Date) && !Buffer.isBuffer(condition)) {
			if ('in' in condition && !condition.in.includes(value)) return false;
			if ('gt' in condition && !(value > condition.gt)) return false;
			if ('lt' in condition && !(value < condition.lt)) return false;
			if ('lte' in condition && !(value <= condition.lte)) return false;
			if ('not' in condition && value === condition.not) return false;
			continue;
		}
		if (condition instanceof Date ? value?.getTime() !== condition.getTime() : value !== condition) return false;
	}
	return true;
}

/** Prisma's data, with { increment: n } applied to what's there. */
function apply(row, data) {
	for (const [key, value] of Object.entries(data || {})) {
		if (value && typeof value === 'object' && !(value instanceof Date) && !Buffer.isBuffer(value) && !Array.isArray(value) && 'increment' in value) row[key] = (row[key] ?? 0) + value.increment;
		else row[key] = value;
	}
	return row;
}

const pick = (row, select) => (row && select ? Object.fromEntries(Object.keys(select).map((k) => [k, row[k]])) : row ? { ...row } : null);

function order(rows, orderBy) {
	if (!orderBy) return rows;
	const [[field, direction]] = Object.entries(Array.isArray(orderBy) ? orderBy[0] : orderBy);
	return [...rows].sort((a, b) => (a[field] < b[field] ? -1 : a[field] > b[field] ? 1 : 0) * (direction === 'desc' ? -1 : 1));
}

/** `defaults`: the schema's column defaults, which Prisma would fill in. */
function table(keyOf, defaults = {}) {
	const rows = new Map();
	const flat = (where) => {
		const out = {};
		for (const [key, value] of Object.entries(where || {})) {
			if (value && typeof value === 'object' && !(value instanceof Date) && !Array.isArray(value) && key.includes('_') && !('in' in value || 'gt' in value || 'lt' in value || 'lte' in value || 'not' in value)) Object.assign(out, value);
			else out[key] = value;
		}
		return out;
	};
	const api = {
		rows,
		findUnique: async ({ where, select }) => pick([...rows.values()].find((row) => matches(row, flat(where))), select),
		findFirst: async ({ where, select }) => pick([...rows.values()].find((row) => matches(row, flat(where))), select),
		findMany: async ({ where, orderBy, select } = {}) => order([...rows.values()].filter((row) => matches(row, flat(where))), orderBy).map((row) => pick(row, select)),
		count: async ({ where }) => [...rows.values()].filter((row) => matches(row, flat(where))).length,
		create: async ({ data }) => {
			const key = keyOf(data);
			if (rows.has(key)) {
				const error = new Error('Unique constraint failed');
				error.code = 'P2002';
				throw error;
			}
			rows.set(key, { createdAt: new Date(), revokedAt: null, ...defaults, ...data });
			return { ...rows.get(key) };
		},
		update: async ({ where, data }) => {
			const row = [...rows.values()].find((candidate) => matches(candidate, flat(where)));
			if (!row) throw new Error('Record to update not found');
			apply(row, data);
			return { ...row };
		},
		upsert: async ({ where, create, update }) => {
			const row = [...rows.values()].find((candidate) => matches(candidate, flat(where)));
			if (row) {
				apply(row, update);
				return { ...row };
			}
			return api.create({ data: create });
		},
		updateMany: async ({ where, data }) => {
			let count = 0;
			for (const row of rows.values()) {
				if (matches(row, flat(where))) {
					apply(row, data);
					count += 1;
				}
			}
			return { count };
		},
		delete: async ({ where }) => {
			for (const [key, row] of rows) {
				if (matches(row, flat(where))) {
					rows.delete(key);
					return { ...row };
				}
			}
			throw new Error('Record to delete does not exist');
		},
		deleteMany: async ({ where }) => {
			let count = 0;
			for (const [key, row] of rows) {
				if (matches(row, flat(where))) {
					rows.delete(key);
					count += 1;
				}
			}
			return { count };
		},
	};
	return api;
}

function makeDb() {
	const tables = {
		e2eeIdentity: table((row) => row.userId, { recoveryGeneration: 0 }),
		e2eeDevice: table((row) => `${row.userId}|${row.keyId}`),
		e2eeWorkspaceKey: table((row) => `${row.workspaceId}|${row.userId}|${row.recipient}|${row.epoch}`),
		e2eePairingSession: table((row) => row.id, { purpose: 'own-device', status: 'waiting', holderTokenHash: null, holderDeviceKeyId: null }),
		e2eePairingMessage: table((row) => `${row.sessionId}|${row.seq}`),
		browserSignOut: table((row) => `${row.userId}|${row.knownDeviceId}`),
		userPasskey: table((row) => `${row.userId}|${row.credentialId}`, { prfEnabled: false, transports: [], label: '' }),
		e2eePasskeyWrap: table((row) => `${row.userId}|${row.credentialId}`, { updatedAt: new Date() }),
		e2eeRecoveryDelivery: table((row) => `${row.userId}|${row.deviceKeyId}`),
		// What a new phrase and Start over ask of it: whether a workspace is live, encrypted, locked.
		workspace: table((row) => row.id, { deletedAt: null, encrypted: true, e2eeLockedArchiveId: null }),
		workspaceMember: table((row) => `${row.userId}|${row.workspaceId}`, { role: 'OWNER' }),
		// Who was checked in to an encrypted workspace (server/e2eePeople.js, plan decision 66).
		e2eeAdmission: table((row) => `${row.workspaceId}|${row.userId}`),
		e2eeIdentityArchive: table((row) => row.id, { devices: [] }),
		user: table((row) => row.id, { disabled: false }),
	};
	const db = {
		...tables,
		async $transaction(work) {
			if (Array.isArray(work)) return Promise.all(work);
			// All or nothing, as Postgres does: a callback that throws leaves every table as it was.
			const before = Object.entries(tables).map(([name, t]) => [name, new Map([...t.rows].map(([key, row]) => [key, { ...row }]))]);
			try {
				return await work(db);
			} catch (error) {
				for (const [name, rows] of before) {
					tables[name].rows.clear();
					for (const [key, row] of rows) tables[name].rows.set(key, row);
				}
				throw error;
			}
		},
	};
	// Start over's archive: its id made here, as the column default does; deleting it unlocks what
	// pointed at it (ON DELETE SET NULL); its live workspaces as the relation reads them.
	const createArchive = db.e2eeIdentityArchive.create;
	db.e2eeIdentityArchive.create = async ({ data, select }) => {
		const row = await createArchive({ data: { id: require('node:crypto').randomUUID(), archivedAt: new Date(), ...data } });
		return pick(row, select);
	};
	for (const name of ['delete', 'deleteMany']) {
		const original = db.e2eeIdentityArchive[name];
		db.e2eeIdentityArchive[name] = async (args) => {
			const before = new Set(db.e2eeIdentityArchive.rows.keys());
			const result = await original(args);
			for (const id of before) {
				if (db.e2eeIdentityArchive.rows.has(id)) continue;
				for (const workspace of db.workspace.rows.values()) if (workspace.e2eeLockedArchiveId === id) workspace.e2eeLockedArchiveId = null;
			}
			return result;
		};
	}
	const findArchives = db.e2eeIdentityArchive.findMany;
	db.e2eeIdentityArchive.findMany = async ({ select, ...args } = {}) => {
		const rows = await findArchives(args);
		return rows.map((row) => {
			const out = select ? pick(row, Object.fromEntries(Object.entries(select).filter(([key]) => key !== 'workspaces'))) : row;
			if (select?.workspaces) {
				out.workspaces = [...db.workspace.rows.values()]
					.filter((workspace) => workspace.e2eeLockedArchiveId === row.id && matches(workspace, select.workspaces.where))
					.map((workspace) => pick(workspace, select.workspaces.select));
			}
			return out;
		});
	};
	// A membership filtered by, and joined to, its workspace (`workspace: { is: ... }`).
	const findMembers = db.workspaceMember.findMany;
	db.workspaceMember.findMany = async ({ where = {}, select, ...args } = {}) => {
		const { workspace: workspaceWhere, ...own } = where;
		const rows = (await findMembers({ where: own, ...args })).filter((row) => {
			if (!workspaceWhere) return true;
			const workspace = db.workspace.rows.get(row.workspaceId);
			return Boolean(workspace) && matches(workspace, workspaceWhere.is);
		});
		return rows.map((row) => {
			const out = select ? pick(row, Object.fromEntries(Object.entries(select).filter(([key]) => key !== 'workspace'))) : row;
			if (select?.workspace) out.workspace = pick(db.workspace.rows.get(row.workspaceId), select.workspace.select);
			return out;
		});
	};
	// An identity's passkey copies and waiting deliveries go with it (ON DELETE CASCADE).
	const deleteIdentity = db.e2eeIdentity.delete;
	db.e2eeIdentity.delete = async (args) => {
		const row = await deleteIdentity(args);
		await db.e2eePasskeyWrap.deleteMany({ where: { userId: row.userId } });
		await db.e2eeRecoveryDelivery.deleteMany({ where: { userId: row.userId } });
		return row;
	};
	// A passkey's sealed copy goes with it, as the foreign key's ON DELETE CASCADE does.
	const deletePasskeys = db.userPasskey.deleteMany;
	db.userPasskey.deleteMany = async (args) => {
		const before = [...db.userPasskey.rows.values()].map((row) => ({ ...row }));
		const result = await deletePasskeys(args);
		for (const row of before) {
			if (!db.userPasskey.rows.has(`${row.userId}|${row.credentialId}`)) await db.e2eePasskeyWrap.deleteMany({ where: { userId: row.userId, credentialId: row.credentialId } });
		}
		return result;
	};
	// Messages go with their session, as the foreign key's ON DELETE CASCADE does.
	const deleteSessions = db.e2eePairingSession.deleteMany;
	db.e2eePairingSession.deleteMany = async (args) => {
		const before = new Set(db.e2eePairingSession.rows.keys());
		const result = await deleteSessions(args);
		for (const id of before) if (!db.e2eePairingSession.rows.has(id)) await db.e2eePairingMessage.deleteMany({ where: { sessionId: id } });
		return result;
	};
	return db;
}

module.exports = { makeDb };
