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
			continue;
		}
		if (condition instanceof Date ? value?.getTime() !== condition.getTime() : value !== condition) return false;
	}
	return true;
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
			if (value && typeof value === 'object' && !(value instanceof Date) && !Array.isArray(value) && key.includes('_') && !('in' in value || 'gt' in value || 'lt' in value || 'lte' in value)) Object.assign(out, value);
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
			Object.assign(row, data);
			return { ...row };
		},
		upsert: async ({ where, create, update }) => {
			const row = [...rows.values()].find((candidate) => matches(candidate, flat(where)));
			if (row) {
				Object.assign(row, update);
				return { ...row };
			}
			return api.create({ data: create });
		},
		updateMany: async ({ where, data }) => {
			let count = 0;
			for (const row of rows.values()) {
				if (matches(row, flat(where))) {
					Object.assign(row, data);
					count += 1;
				}
			}
			return { count };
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
		// Only what a new recovery phrase asks of it: whether a workspace is still live.
		workspace: table((row) => row.id, { deletedAt: null }),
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
