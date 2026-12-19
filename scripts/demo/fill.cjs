'use strict';

// Fills the demo: signs people up, has them share and accept, and writes their notes, all through a
// running copy of the app. For screenshots.
//
//   npm run demo:fill                      first time
//   npm run demo:fill -- --start-over      wipe the demo and fill it again
//
// Starting over refuses if you've added anything yourself (photos, PDFs, drawings, notes, profile
// pictures), because those can't be made again by a script. --lose-my-additions overrides that.

const fs = require('node:fs');
const path = require('node:path');
const Y = require('yjs');
const { DEMO_DB, DEMO_DIR, DEMO_UPLOADS, GUIDE_FILE, RECORD_FILE, demoDatabaseUrl, databaseExists, dropDatabase, isDemoServerUp, readSecrets } = require('./demoEnv.cjs');
const { loadAppCode } = require('./appCode.cjs');
const { avatarPng } = require('./avatars.cjs');
const { DemoClient } = require('./client.cjs');
const { startDemoServer } = require('./server.cjs');
const { planNotes, referencesFor, writeOrganizers, writeNote, writeRegistry } = require('./notes.cjs');
const { reminderTime } = require('./dates.cjs');
const { giveItAPast } = require('./history.cjs');
const { writeGuide } = require('./guide.cjs');
const { PEOPLE, SIGN_UP_ORDER, WORKSPACES, OPENS_ON } = require('./content/people.cjs');

const GROUPS = [require('./content/home.cjs'), require('./content/northline.cjs'), ...require('./content/personal.cjs')];
const DEVICE_ID = 'demo';
const SAVE_LIMIT_MS = 60_000;
const NOTES_AT_ONCE = 6;

function openDatabase() {
	const { PrismaClient } = require('@prisma/client');
	return new PrismaClient({ datasources: { db: { url: demoDatabaseUrl() } } });
}

/**
 * Every note that isn't in `docIds`. Sorted out here rather than in the query because the rooms to
 * skip are named "<workspace>:__labels_registry__", and an underscore is a wildcard to LIKE.
 */
async function findOtherNotes(prisma, docIds) {
	const known = new Set(docIds);
	const documents = await prisma.document.findMany({ select: { docId: true } });
	return documents.map((row) => row.docId).filter((docId) => !known.has(docId) && !/:__\w+__$/.test(docId));
}

/** What's in the demo that this script didn't put there. Null if the demo is empty. */
async function findAdditions() {
	if (!(await databaseExists(DEMO_DB))) return null;
	const prisma = openDatabase();
	try {
		if ((await prisma.user.count()) === 0) return null;
		let filled = null;
		try {
			filled = JSON.parse(fs.readFileSync(RECORD_FILE, 'utf8'));
		} catch {
			// No record means the last fill died half way, so there are no notes or profile pictures of
			// yours to compare. Photos and PDFs never come from this script and are counted regardless.
		}
		const photos = await prisma.noteImage.count();
		const PDFs = await prisma.noteDocument.count();
		if (!filled) return { photos, PDFs };
		const knownAvatars = new Set(filled.avatars);
		const users = await prisma.user.findMany({ select: { profileImage: true } });
		return {
			photos,
			PDFs,
			'notes or drawings': (await findOtherNotes(prisma, filled.notes)).length,
			'profile pictures': users.filter(({ profileImage }) => profileImage && !knownAvatars.has(profileImage)).length,
		};
	} catch (error) {
		// The tables aren't there yet: a first run that never got as far as creating them.
		if (error.code === 'P2021') return null;
		throw error;
	} finally {
		await prisma.$disconnect();
	}
}

async function clearTheWay(flags) {
	const additions = await findAdditions();
	if (!additions) return;
	const list = Object.entries(additions)
		.filter(([, count]) => count > 0)
		.map(([what, count]) => `${count} ${count === 1 ? what.replace(/s\b/g, '') : what}`)
		.join(', ');
	if (!flags.has('--start-over')) {
		throw new Error(`The demo is already filled${list ? ` and has ${list} of yours` : ''}. Run "npm run demo" to open it, or add --start-over to wipe it and fill it again.`);
	}
	if (list && !flags.has('--lose-my-additions')) {
		throw new Error(`Starting over would delete ${list} you added. "npm run demo:save" keeps a copy; then add --lose-my-additions if you really want to wipe it.`);
	}
	await dropDatabase(DEMO_DB);
	fs.rmSync(DEMO_UPLOADS, { recursive: true, force: true });
	fs.rmSync(RECORD_FILE, { force: true });
}

/** Runs `job` on every item, a few at a time. The first failure stops the rest. */
async function forEachFew(items, job) {
	const queue = [...items];
	await Promise.all(Array.from({ length: NOTES_AT_ONCE }, async () => {
		while (queue.length > 0) {
			try {
				await job(queue.shift());
			} catch (error) {
				queue.length = 0;
				throw error;
			}
		}
	}));
}

async function until(check, problem) {
	const deadline = Date.now() + SAVE_LIMIT_MS;
	for (;;) {
		const answer = await check();
		if (answer === true) return;
		if (Date.now() > deadline) throw new Error(`${problem}${answer ? `: ${answer}` : ''}`);
		await new Promise((resolve) => { setTimeout(resolve, 200); });
	}
}

async function signEveryoneUp(password) {
	const clients = {};
	for (const key of SIGN_UP_ORDER) {
		clients[key] = new DemoClient(key, PEOPLE[key]);
		await clients[key].signUp(password, await avatarPng(PEOPLE[key].look));
	}
	return clients;
}

async function createWorkspaces(clients) {
	const ids = {};
	for (const [key, { name, owner, members, invited }] of Object.entries(WORKSPACES)) {
		const { workspace } = await clients[owner].request('POST', '/api/workspaces', { name });
		ids[key] = workspace.id;
		const send = (person, role) => clients[owner].request('POST', `/api/workspaces/${workspace.id}/invites`, {
			identifier: clients[person].email,
			role,
			sendEmail: false,
		});
		for (const [person, role] of Object.entries(members)) {
			const { inviteId } = await send(person, role);
			await clients[person].request('POST', '/api/invites/accept', { inviteId });
		}
		for (const [person, role] of Object.entries(invited ?? {})) await send(person, role);
	}
	return ids;
}

/** Colours and pins belong to each person, not to the note. */
async function setPreferences(clients, notes) {
	for (const client of Object.values(clients)) {
		const noteColorsByNoteId = {};
		const notePinsByDocId = {};
		for (const note of notes) {
			const color = note.colors?.[client.key];
			if (color) noteColorsByNoteId[note.aliases[client.key] ?? note.noteId] = color;
			if (note.pinnedBy?.includes(client.key)) notePinsByDocId[note.docId] = true;
		}
		await client.request('POST', `/api/user/preferences?deviceId=${DEVICE_ID}`, { noteColorsByNoteId, notePinsByDocId });
	}
}

async function setReminders(clients, notes) {
	for (const note of notes.filter((candidate) => candidate.reminder)) {
		await clients[note.reminder.for].request('PUT', '/api/push/reminder', {
			deviceId: DEVICE_ID,
			docId: note.docId,
			noteId: note.noteId,
			workspaceId: note.workspaceId,
			noteTitle: note.title,
			reminderAt: reminderTime(note.reminder),
		});
	}
}

/** Reads every note back out of the database and compares it with what was asked for. */
async function checkEverythingSaved(prisma, notes) {
	await until(async () => {
		const rows = await prisma.document.findMany({ select: { docId: true, state: true } });
		const states = new Map(rows.map((row) => [row.docId, row.state]));
		for (const note of notes) {
			const state = states.get(note.docId);
			if (!state) return `"${note.title}" is missing`;
			const doc = new Y.Doc();
			Y.applyUpdate(doc, new Uint8Array(state));
			const metadata = doc.getMap('metadata');
			const hasBody = note.type === 'checklist' ? doc.getArray('checklist').length > 0 : doc.getText('content').length > 0;
			if (doc.getText('title').toString() !== note.title || metadata.get('type') !== note.type || !hasBody) {
				return `"${note.title}" is incomplete`;
			}
			if (metadata.get('labelIds').length !== (note.labels ?? []).length) return `"${note.title}" lost its labels`;
			doc.destroy();
		}
		for (const workspaceId of new Set(notes.map((note) => note.workspaceId))) {
			const state = states.get(`${workspaceId}:__notes_registry__`);
			const registry = new Y.Doc();
			if (state) Y.applyUpdate(registry, new Uint8Array(state));
			const expected = notes.filter((note) => note.workspaceId === workspaceId).map((note) => note.noteId);
			if (registry.getArray('noteOrder').toArray().join() !== expected.join()) return 'a workspace has the wrong notes on its grid';
			registry.destroy();
		}
		return true;
	}, 'The server never saved everything');
}

async function fill(prisma) {
	const app = loadAppCode();
	const { password } = readSecrets();

	console.log(`Signing up ${SIGN_UP_ORDER.length} people...`);
	const clients = await signEveryoneUp(password);
	const workspaceIds = await createWorkspaces(clients);
	const plan = planNotes(GROUPS, workspaceIds, clients);
	const notes = [...plan.values()];
	const refs = referencesFor(plan, clients);

	console.log(`Writing ${notes.length} notes...`);
	const waitForSaved = (docId) => until(
		async () => (await prisma.document.count({ where: { docId } })) > 0,
		'The server never saved a note'
	);
	const places = GROUPS.map((group) => ({
		group,
		owner: clients[group.personal ?? WORKSPACES[group.workspace].owner],
		workspaceId: group.personal ? clients[group.personal].personalWorkspaceId : workspaceIds[group.workspace],
	}));
	const organizersByWorkspace = new Map();
	await forEachFew(places, async ({ group, owner, workspaceId }) => {
		organizersByWorkspace.set(workspaceId, await writeOrganizers(app, group, workspaceId, owner));
		await writeRegistry(workspaceId, owner, notes);
	});
	await forEachFew(notes, (note) => writeNote(app, note, {
		clients,
		refs,
		waitForSaved,
		organizers: organizersByWorkspace.get(note.workspaceId),
	}));

	console.log('Colours, pins, reminders and dates...');
	await setPreferences(clients, notes);
	await setReminders(clients, notes);
	for (const [key, workspace] of Object.entries(OPENS_ON)) {
		await clients[key].request('POST', `/api/workspaces/${workspaceIds[workspace]}/activate`, { deviceId: DEVICE_ID });
	}
	await checkEverythingSaved(prisma, notes);
	// The welcome note every account starts with is off the grid by now; this is the note itself.
	await prisma.document.deleteMany({ where: { docId: { in: await findOtherNotes(prisma, notes.map((note) => note.docId)) } } });
	await giveItAPast(prisma, { clients, signUpOrder: SIGN_UP_ORDER, workspaces: WORKSPACES, workspaceIds, notes });

	fs.writeFileSync(RECORD_FILE, JSON.stringify({
		notes: notes.map((note) => note.docId),
		avatars: Object.values(clients).map((client) => client.avatarUrl),
	}));
	writeGuide({ password, clients, signUpOrder: SIGN_UP_ORDER, workspaces: WORKSPACES, notes });
}

async function main() {
	if (await isDemoServerUp()) throw new Error('The demo is running. Stop it first (Ctrl+C in its window).');
	await clearTheWay(new Set(process.argv.slice(2)));
	fs.mkdirSync(DEMO_DIR, { recursive: true });

	console.log('Starting a demo server...');
	const log = fs.openSync(path.join(DEMO_DIR, 'fill.log'), 'w');
	const server = await startDemoServer({ stdio: ['ignore', log, log] });
	const prisma = openDatabase();
	try {
		await fill(prisma);
	} finally {
		await prisma.$disconnect();
		server.kill();
	}
	console.log(`\nDone. The accounts and password are in ${path.relative(process.cwd(), GUIDE_FILE)}.\nOpen the demo with: npm run demo`);
}

main().catch((error) => {
	console.error(`\n${error.message}`);
	process.exit(1);
});
