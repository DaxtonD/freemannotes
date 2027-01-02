'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Readable } = require('node:stream');
const Y = require('yjs');
const { createNoteShareRouter } = require('../../server/noteShareRouter');
const { createShareRouter } = require('../../server/shareRouter');
const { createInviteRouter } = require('../../server/inviteRouter');

// A workspace, the people around it, and the real sharing routes running against tables held in
// memory. For tests about who can get at what: they call the routes the way an app would, or the
// way somebody trying something on would, and look at who ended up with access.

// ── A small in-memory stand-in for the tables involved ────────────────────────────────────────

function matches(row, where = {}) {
	return Object.entries(where).every(([key, want]) => {
		if (key === 'OR') return want.some((option) => matches(row, option));
		if (key === 'AND') return want.every((option) => matches(row, option));
		const have = row[key] ?? null;
		if (want === undefined) return true;
		if (want === null || typeof want !== 'object' || want instanceof Date) return have === want;
		if ('is' in want) return have !== null && matches(have, want.is);
		if ('isNot' in want) return want.isNot === null ? have !== null : !(have && matches(have, want.isNot));
		if ('some' in want) return Array.isArray(have) && have.some((item) => matches(item, want.some));
		if ('equals' in want) {
			return want.mode === 'insensitive'
				? String(have ?? '').toLowerCase() === String(want.equals).toLowerCase()
				: have === want.equals;
		}
		if ('in' in want) return want.in.includes(have);
		if ('not' in want) return have !== want.not;
		if ('gt' in want) return have !== null && have > want.gt;
		if ('lt' in want) return have !== null && have < want.lt;
		// A filter on a related row, written without `is` (Prisma allows both).
		if (have && typeof have === 'object' && !Array.isArray(have)) return matches(have, want);
		throw new Error(`fake database: no support for ${key}: ${JSON.stringify(want)}`);
	});
}

function table(rows, { defaults = () => ({}), unique = [], join = (row) => row, relate = (row) => row } = {}) {
	const flatten = (where) => Object.assign({}, ...Object.entries(where).map(([key, value]) => (key.includes('_') ? value : { [key]: value })));
	const clash = (row) => rows.find((other) => other !== row && unique.some((keys) => keys.every((key) => row[key] != null && other[key] === row[key])));
	const insert = (data) => {
		const row = { id: randomUUID(), createdAt: new Date(), updatedAt: new Date(), ...defaults(), ...data };
		if (clash(row)) throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
		rows.push(row);
		return row;
	};
	const change = (row, data) => Object.assign(row, data, { updatedAt: new Date() });
	const select = (where) => rows.filter((row) => matches(relate(row), where));
	const find = (where) => select(flatten(where))[0];
	return {
		rows,
		findUnique: async ({ where }) => { const row = find(where); return row ? join(row) : null; },
		findFirst: async ({ where, orderBy }) => {
			const found = select(where);
			const [key] = Object.keys(orderBy || {});
			if (key) found.sort((a, b) => (orderBy[key] === 'desc' ? b[key] - a[key] : a[key] - b[key]));
			return found[0] ? join(found[0]) : null;
		},
		findMany: async ({ where } = {}) => select(where).map(join),
		count: async ({ where } = {}) => select(where).length,
		create: async ({ data }) => join(insert(data)),
		createMany: async ({ data, skipDuplicates }) => {
			let count = 0;
			for (const item of data) {
				try { insert(item); count += 1; } catch (error) { if (!skipDuplicates) throw error; }
			}
			return { count };
		},
		update: async ({ where, data }) => {
			const row = find(where);
			if (!row) throw Object.assign(new Error('Record to update not found'), { code: 'P2025' });
			return join(change(row, data));
		},
		delete: async ({ where }) => {
			const row = find(where);
			if (!row) throw Object.assign(new Error('Record to delete does not exist'), { code: 'P2025' });
			return rows.splice(rows.indexOf(row), 1)[0];
		},
		deleteMany: async ({ where }) => {
			const gone = select(where);
			gone.forEach((row) => rows.splice(rows.indexOf(row), 1));
			return { count: gone.length };
		},
		updateMany: async ({ where, data }) => {
			const found = select(where);
			found.forEach((row) => change(row, data));
			return { count: found.length };
		},
		upsert: async ({ where, update, create }) => { const row = find(where); return join(row ? change(row, update) : insert(create)); },
	};
}

function noteState({ type = 'text', drawingIds = [] } = {}) {
	const doc = new Y.Doc();
	doc.transact(() => {
		doc.getText('title').insert(0, 'a note');
		doc.getMap('metadata').set('type', type);
		doc.getArray('drawingIds').insert(0, drawingIds);
	});
	return Buffer.from(Y.encodeStateAsUpdate(doc));
}

function registryState(noteIds) {
	const doc = new Y.Doc();
	doc.getArray('noteOrder').insert(0, noteIds);
	return Buffer.from(Y.encodeStateAsUpdate(doc));
}

/**
 * Alice owns a workspace with two notes. Each has a drawing attached. Bob is an outsider: he has a
 * workspace of his own and whatever Alice shares with him. Fresh ids every time, because
 * workspaceAccess caches memberships for the whole process.
 */
function makeWorld() {
	const alice = { id: randomUUID(), email: 'alice@example.com', name: 'Alice', disabled: false };
	const bob = { id: randomUUID(), email: 'bob@example.com', name: 'Bob', disabled: false };
	const ws = randomUUID();
	const bobWs = randomUUID();
	const ids = { note: randomUUID(), other: randomUUID(), drawing: randomUUID(), otherDrawing: randomUUID() };
	const room = Object.fromEntries(Object.entries(ids).map(([key, id]) => [key, `${ws}:${id}`]));
	const users = [alice, bob];
	const workspaces = [
		{ id: ws, name: 'Alice', deletedAt: null, ownerUserId: alice.id, systemKind: null },
		{ id: bobWs, name: 'Bob', deletedAt: null, ownerUserId: bob.id, systemKind: 'PERSONAL' },
	];
	const members = [
		{ userId: alice.id, workspaceId: ws, role: 'OWNER' },
		{ userId: bob.id, workspaceId: bobWs, role: 'OWNER' },
	];
	const documents = [
		{ docId: room.note, workspaceId: ws, state: noteState({ drawingIds: [ids.drawing] }) },
		{ docId: room.other, workspaceId: ws, state: noteState({ drawingIds: [ids.otherDrawing] }) },
		{ docId: room.drawing, workspaceId: ws, state: noteState({ type: 'drawing' }) },
		{ docId: room.otherDrawing, workspaceId: ws, state: noteState({ type: 'drawing' }) },
		{ docId: `${ws}:__notes_registry__`, workspaceId: ws, state: registryState([ids.note, ids.other]) },
	];
	const person = (id) => users.find((user) => user.id === id) || null;
	const placements = [];
	const invitations = [];
	const prisma = {
		user: table(users),
		workspace: table(workspaces),
		workspaceMember: table(members, {
			unique: [['userId', 'workspaceId']],
			join: (row) => ({ ...row, user: person(row.userId), workspace: workspaces.find((item) => item.id === row.workspaceId) || null }),
			relate: (row) => {
				const workspace = workspaces.find((item) => item.id === row.workspaceId) || null;
				return {
					...row,
					user: person(row.userId),
					workspace: workspace && { ...workspace, members: members.filter((member) => member.workspaceId === workspace.id) },
				};
			},
		}),
		document: table(documents),
		noteSharePlacement: table(placements, { defaults: () => ({ deletedAt: null }), unique: [['collaboratorId'], ['invitationId']] }),
		noteShareInvitation: table(invitations, {
			defaults: () => ({ status: 'PENDING', revokedAt: null, respondedAt: null, source: 'direct' }),
			join: (row) => ({ ...row, inviter: person(row.inviterUserId), invitee: person(row.inviteeUserId), placement: placements.find((item) => item.invitationId === row.id) || null }),
		}),
		noteCollaborator: table([], {
			defaults: () => ({ revokedAt: null, invitationId: null }),
			unique: [['docId', 'userId'], ['invitationId']],
			join: (row) => ({ ...row, user: person(row.userId) }),
			relate: (row) => ({ ...row, user: person(row.userId) }),
		}),
		inviteToken: table([], {
			defaults: () => ({ used: false }),
			join: (row) => ({ ...row, creator: person(row.createdByUserId), workspace: workspaces.find((item) => item.id === row.workspaceId) || null }),
			relate: (row) => ({ ...row, creator: person(row.createdByUserId) }),
		}),
		shareAccessToken: table([], {
			defaults: () => ({ revokedAt: null }),
			join: (row) => ({ ...row, creator: person(row.createdByUserId), sourceWorkspace: null }),
		}),
		// Encrypted workspaces' wrapped keys: removing a member deletes theirs (server/workspaceMembers.js).
		e2eeWorkspaceKey: table([]),
		// ...and ends any check they were part of (server/e2eePersonCheck.js endChecksOf).
		e2eePairingSession: table([]),
		e2eePairingMessage: table([]),
		$transaction: async (work) => (typeof work === 'function' ? work(prisma) : Promise.all(work)),
	};
	// The routes read a collaborator with its invitation, placement and user.
	const plain = prisma.noteCollaborator.findUnique;
	prisma.noteCollaborator.findUnique = async (args) => {
		const row = await plain(args);
		const invitation = invitations.find((item) => item.id === row?.invitationId) || null;
		return row && {
			...row,
			user: person(row.userId),
			invitation: invitation && { ...invitation, inviter: person(invitation.inviterUserId) },
			placement: placements.find((item) => item.collaboratorId === row.id) || null,
		};
	};
	// Activity cards are somebody else's tests; the routes treat them as best effort.
	const quiet = new Proxy({}, { get: (_, name) => async () => (name === 'findMany' ? [] : { id: randomUUID() }) });
	prisma.activity = quiet;
	prisma.activityTarget = quiet;
	prisma.activityRead = quiet;

	const events = [];
	const router = createNoteShareRouter({ prisma, onWorkspaceMetadataChanged: async (event) => { events.push(event.reason); } });
	const shareRouter = createShareRouter({ prisma });
	const inviteRouter = createInviteRouter({ prisma, onWorkspaceMetadataChanged: async (event) => { events.push(event.reason); } });
	const session = { [alice.id]: { userId: alice.id, workspaceId: ws }, [bob.id]: { userId: bob.id, workspaceId: bobWs } };
	const as = (user, handler) => (method, url, body = {}) => new Promise((resolve) => {
		const req = Readable.from([Buffer.from(JSON.stringify(body))]);
		Object.assign(req, { method, url, auth: session[user.id], headers: { host: 'notes.test', origin: 'http://notes.test' } });
		const res = {
			writeHead(status) { this.statusCode = status; },
			end(text) { resolve({ status: this.statusCode, body: text ? JSON.parse(text) : null }); },
		};
		assert.equal(handler(req, res), true, `${method} ${url} was not handled`);
	});
	const call = { alice: as(alice, router), bob: as(bob, router), aliceLinks: as(alice, shareRouter), bobLinks: as(bob, shareRouter), aliceMembers: as(alice, inviteRouter), bobMembers: as(bob, inviteRouter) };
	/** Somebody else, with a workspace of their own. Give them a role to put them in Alice's too. */
	const addPerson = (name, role = null) => {
		const user = { id: randomUUID(), email: `${name.toLowerCase()}@example.com`, name, disabled: false };
		const home = randomUUID();
		users.push(user);
		workspaces.push({ id: home, name, deletedAt: null, ownerUserId: user.id, systemKind: 'PERSONAL' });
		members.push({ userId: user.id, workspaceId: home, role: 'OWNER' });
		if (role) members.push({ userId: user.id, workspaceId: ws, role });
		session[user.id] = { userId: user.id, workspaceId: role ? ws : home };
		return { user, notes: as(user, router), links: as(user, shareRouter), members: as(user, inviteRouter) };
	};

	const rowFor = (docId, user = bob) => prisma.noteCollaborator.rows.find((row) => row.docId === docId && row.userId === user.id) || null;
	const isOn = (docId, user = bob) => { const row = rowFor(docId, user); return Boolean(row && !row.revokedAt); };
	const invite = (docId = room.note, extra = {}) => prisma.noteShareInvitation.create({ data: {
		docId, sourceWorkspaceId: ws, sourceNoteId: docId.split(':')[1], inviterUserId: alice.id,
		inviteeUserId: bob.id, inviteeEmail: bob.email, inviteeName: bob.name, role: 'EDITOR', ...extra,
	} });
	const accept = (invitation) => call.bob('POST', `/api/note-shares/invitations/${invitation.id}/accept`, { target: 'personal' });
	const join = async (docId = room.note, role = 'EDITOR') => {
		const invitation = await invite(docId, { role });
		assert.equal((await accept(invitation)).status, 200);
		return invitation;
	};
	const openDrawing = (parentDocId, drawingDocId, who = call.bob) => who('POST', '/api/note-shares/attached-drawing-access', { parentDocId, drawingDocId });
	const remove = (docId = room.note, who = call.alice) => who('DELETE', `/api/note-shares/collaborators/${rowFor(docId).id}`);
	return { prisma, addPerson, users, alice, bob, ws, bobWs, ids, room, members, documents, events, call, rowFor, isOn, invite, accept, join, openDrawing, remove };
}

/**
 * Real time has to pass between "made" and "removed" for one to be after the other. Also lets the
 * announcements out: the routes send those after they've answered.
 */
const tick = () => new Promise((resolve) => { setTimeout(resolve, 5); });

module.exports = { makeWorld, noteState, registryState, table, tick };
