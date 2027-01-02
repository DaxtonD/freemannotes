'use strict';

// Checking a person in, end to end, on a REAL PostgreSQL (plan decision 66, step 4): two people's
// devices, each with its own key store and real keys, running the app's own flows
// (src/core/e2ee/personCheckFlow.ts) over the app's own API modules, against the real routes. Dan
// makes an encrypted workspace, Jake sets up to join it, they compare pictures, Dan lets him in, and
// Jake's device opens the key, writes his own recovery copy, and reads the same workspace key as Dan.
// Then the ways it must refuse: a key from someone Jake never checked, a server showing a different
// identity, a device slipped into the list.
//
// Skipped unless E2EE_TEST_DATABASE_URL names a THROWAWAY database with the migrations applied. See
// tests/encrypted-relay-postgres.test.js for how to start one.

process.env.AUTH_JWT_SECRET = 'only-for-tests-0123456789abcdef0123456789';
process.env.APP_URL = 'https://notes.test';

require('ts-node/register/transpile-only');

const path = require('node:path');
const { Readable } = require('node:stream');
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');

// The app's fetch helper hands each request to the real routers, as whoever is acting. Installed
// before anything imports network.ts.
const bridge = { signedIn: null, routers: [] };
const networkPath = path.join(__dirname, '..', 'src', 'core', 'network.ts');
require.cache[networkPath] = {
	id: networkPath,
	filename: networkPath,
	loaded: true,
	exports: {
		fetchWithTimeout: (input, init = {}) => new Promise((resolve, reject) => {
			const req = Readable.from(init.body === undefined ? [] : [Buffer.from(init.body)]);
			const headers = Object.fromEntries(Object.entries(init.headers || {}).map(([name, value]) => [name.toLowerCase(), value]));
			Object.assign(req, { method: init.method || 'GET', url: String(input), headers: { host: 'notes.test', origin: 'http://notes.test', ...headers }, auth: bridge.signedIn ? { userId: bridge.signedIn } : null, socket: { remoteAddress: '203.0.115.9' } });
			const res = {
				headersSent: false,
				setHeader() {},
				getHeader() {},
				writeHead(status) { this.statusCode = status; this.headersSent = true; },
				end(data) { resolve(new Response(data ? String(data) : null, { status: this.statusCode, headers: { 'content-type': 'application/json' } })); },
			};
			if (!bridge.routers.some((router) => router(req, res))) reject(new Error(`no route: ${init.method} ${input}`));
		}),
	},
};

const { createMemoryKeyStore } = require('../src/core/e2ee/keyStore.ts');
const keys = require('../src/core/e2ee/workspaceKeys.ts');
const { adoptWorkspaceKeys } = require('../src/core/e2ee/becomeDevice.ts');
const { createBecomeDeviceApi } = require('../src/core/e2ee/pairingApi.ts');
const peopleApi = require('../src/core/e2ee/personCheckApi.ts');
const { PersonJoinerFlow, PersonHolderFlow } = require('../src/core/e2ee/personCheckFlow.ts');
const { letPersonIn, letCheckedPersonIn, NotCheckedError } = require('../src/core/e2ee/letPersonIn.ts');
const { toBase64Url, fromBase64Url } = require('../src/core/e2ee/base64url.ts');
const { parseCreatePayload, writeWorkspaceKeys, setUpIdentity } = require('../server/e2eeKeys');
const { createE2eeRouter } = require('../server/e2eeRouter');
const { createE2eePeopleRouter } = require('../server/e2eePeopleRouter');
const { createWorkspaceRouter } = require('../server/workspaceRouter');

const url = process.env.E2EE_TEST_DATABASE_URL;
const WORDS = ['anchor', 'velvet', 'orbit', 'harvest', 'pigeon', 'timber'];

describe('checking a person in, device to device, on PostgreSQL', { skip: !url && 'set E2EE_TEST_DATABASE_URL to a throwaway database' }, () => {
	let prisma;
	const createdUsers = [];
	const createdWorkspaces = [];

	before(() => {
		const { PrismaClient } = require('@prisma/client');
		prisma = new PrismaClient({ datasources: { db: { url } } });
		const quiet = { waiting: async () => {}, checkStarted: async () => {}, nudged: async () => {}, admitted: async () => {} };
		bridge.routers = [createE2eePeopleRouter({ prisma, notices: quiet }), createE2eeRouter({ prisma }), createWorkspaceRouter({ prisma })];
	});

	after(async () => {
		if (!prisma) return;
		await prisma.workspace.deleteMany({ where: { id: { in: createdWorkspaces } } });
		await prisma.user.deleteMany({ where: { id: { in: createdUsers } } });
		await prisma.$disconnect();
	});

	/** Runs `work` as this person. Everything here is awaited in turn, so two people never overlap. */
	async function as(userId, work) {
		bridge.signedIn = userId;
		try {
			return await work();
		} finally {
			bridge.signedIn = null;
		}
	}

	async function account(name) {
		const id = randomUUID();
		await prisma.user.create({ data: { id, email: `${name.toLowerCase()}-${id.slice(0, 8)}@example.com`, name, passwordHash: 'x' } });
		createdUsers.push(id);
		return { id, store: createMemoryKeyStore() };
	}

	/** Someone making an encrypted workspace on their device, the way POST /api/workspaces does. */
	async function makes(person, name = 'Family') {
		const workspaceId = randomUUID();
		const first = !(await person.store.getPerson(person.id));
		const payload = await keys.prepareEncryptedWorkspace({ store: person.store, userId: person.id, workspaceId, appDeviceId: `${person.id}-app`, phraseWords: first ? WORDS : null });
		await prisma.workspace.create({ data: { id: workspaceId, name, ownerUserId: person.id, encrypted: true } });
		createdWorkspaces.push(workspaceId);
		await prisma.workspaceMember.create({ data: { userId: person.id, workspaceId, role: 'OWNER' } });
		await prisma.$transaction((tx) => writeWorkspaceKeys(tx, { userId: person.id, workspaceId, payload: parseCreatePayload(payload), mayCreateIdentity: async () => true }));
		await keys.confirmSetup(person.store, person.id);
		const stored = await person.store.getPerson(person.id);
		person.deviceKeyId = Buffer.from(stored.device.keyId).toString('hex');
		return workspaceId;
	}

	/** Someone invited in, setting up to join (POST /api/e2ee/setup), waiting. */
	async function joins(person, workspaceId, role = 'EDITOR') {
		await prisma.workspaceMember.create({ data: { userId: person.id, workspaceId, role } });
		if (!(await person.store.getPerson(person.id))) {
			const setup = await keys.prepareJoinSetup({ store: person.store, userId: person.id, appDeviceId: `${person.id}-app`, phraseWords: WORDS });
			await setUpIdentity(prisma, { userId: person.id, raw: { setup }, mayCreateIdentity: async () => true });
			await keys.confirmSetup(person.store, person.id);
		}
		const stored = await person.store.getPerson(person.id);
		person.deviceKeyId = Buffer.from(stored.device.keyId).toString('hex');
	}

	/** Dan and Jake, running the whole check through their own flows. Returns both flows. */
	async function check(dan, jake, workspaceId, { jakeApi = peopleApi.defaultPeopleApi, danApi = peopleApi.defaultPeopleApi } = {}) {
		const joiner = new PersonJoinerFlow({ userId: jake.id, workspaceId, appDeviceId: 'jake-phone', label: 'Pixel', store: jake.store, api: jakeApi, pollMs: 0 });
		await as(jake.id, () => joiner.start());
		const waiting = await as(dan.id, () => peopleApi.listAwaiting());
		const sessionId = waiting.find((row) => row.userId === jake.id && row.workspaceId === workspaceId)?.openCheckId;
		assert.ok(sessionId, 'Dan sees Jake waiting, with his check open');
		const holder = new PersonHolderFlow({ userId: dan.id, deviceKeyId: dan.deviceKeyId, workspaceId, subjectUserId: jake.id, store: dan.store, api: danApi, pollMs: 0 });
		await as(dan.id, () => holder.start(sessionId));

		const stage = (flow) => flow.getSnapshot().state.stage;
		const turn = async () => {
			await as(jake.id, () => joiner.wake());
			await as(dan.id, () => holder.wake());
		};
		for (let i = 0; i < 8 && !(stage(joiner) === 'pictures' && stage(holder) === 'choosing'); i += 1) await turn();
		assert.equal(stage(joiner), 'pictures', JSON.stringify(joiner.getSnapshot()));
		assert.equal(stage(holder), 'choosing', JSON.stringify(holder.getSnapshot()));
		// Jake reads his seven pictures out; Dan picks each one.
		const { pictures } = joiner.getSnapshot().state;
		for (let round = 0; round < pictures.length; round += 1) await as(dan.id, () => holder.answer(pictures[round]));
		await as(jake.id, () => joiner.confirm());
		for (let i = 0; i < 10 && (joiner.isOpen || holder.isOpen); i += 1) await turn();
		return { joiner, holder };
	}

	async function family() {
		const dan = await account('Dan');
		const jake = await account('Jake');
		const w = await makes(dan);
		await joins(jake, w);
		return { dan, jake, w };
	}

	const opensHere = (person, workspaceId) => keys.openWorkspaceKey(person.store, person.id, workspaceId, 0);

	it('Dan checks Jake in; Jake opens the same workspace key, keeps his own copy, and writes his recovery copy', async () => {
		const { dan, jake, w } = await family();
		assert.equal(await opensHere(jake, w), null, 'nothing to open before');
		const before = await as(jake.id, () => require.cache[networkPath].exports.fetchWithTimeout('/api/workspaces', { method: 'GET' }));
		assert.equal((await before.json()).workspaces.find((row) => row.id === w).waitingForCheck, true, 'the list says he waits');
		const dansList = await as(dan.id, () => require.cache[networkPath].exports.fetchWithTimeout('/api/workspaces', { method: 'GET' }));
		assert.equal((await dansList.json()).workspaces.find((row) => row.id === w).waitingForCheck, false, 'not the one who made it');
		// The admins' members list (server/inviteRouter.js), on the real tables.
		const { readCheckInState, checkInFields } = require('../server/inviteRouter');
		const membersSay = async (userId) => checkInFields(await readCheckInState(prisma, w), userId);
		assert.deepEqual(await membersSay(jake.id), { waitingForCheck: true, checkedInAt: null, checkedInBy: null, checkedInById: null });
		assert.equal((await membersSay(dan.id)).waitingForCheck, false, 'the maker holds the key, with nobody having let him in');
		const { joiner, holder } = await check(dan, jake, w);
		assert.equal(joiner.getSnapshot().state.stage, 'done', JSON.stringify(joiner.getSnapshot()));
		assert.deepEqual(holder.getSnapshot().state, { stage: 'done' });
		assert.equal(await prisma.e2eeAdmission.count({ where: { workspaceId: w, userId: jake.id, admittedByUserId: dan.id } }), 1);
		assert.equal(await prisma.e2eePersonTrust.count({ where: { userId: jake.id, subjectUserId: dan.id } }), 1, 'Jake recorded Dan');
		assert.equal(await prisma.e2eePersonTrust.count({ where: { userId: dan.id, subjectUserId: jake.id } }), 1, 'Dan recorded Jake');

		// The workspace list stops saying "waiting" only once he holds a key.
		const listed = async () => {
			const response = await as(jake.id, () => require.cache[networkPath].exports.fetchWithTimeout('/api/workspaces', { method: 'GET' }));
			assert.equal(response.status, 200);
			return (await response.json()).workspaces.find((row) => row.id === w);
		};
		assert.equal((await listed()).waitingForCheck, false, 'let in: Dan sealed the key to his device');
		const afterwards = await membersSay(jake.id);
		assert.equal(afterwards.waitingForCheck, false);
		assert.equal(afterwards.checkedInById, dan.id, 'the members list names who let him in');
		assert.ok(Number.isFinite(Date.parse(afterwards.checkedInAt)), 'and when');
		const adopted = await as(jake.id, () => adoptWorkspaceKeys({ store: jake.store, api: createBecomeDeviceApi(), userId: jake.id, workspaceIds: [w] }));
		assert.deepEqual(adopted, { opened: [w], failed: [] });
		assert.deepEqual(Buffer.from(await opensHere(jake, w)), Buffer.from(await opensHere(dan, w)), 'the very same key');
		const kept = (await jake.store.getWorkspaceKeys(jake.id, w)).find((row) => row.epoch === 0);
		assert.equal(kept.senderUserId, jake.id, 'kept here sealed by Jake himself');
		assert.equal(await prisma.e2eeWorkspaceKey.count({ where: { workspaceId: w, userId: jake.id, recipient: 'recovery' } }), 1, 'his recovery copy, for his other devices');

		// Dan's next workspace, and Jake joins it: no pictures this time.
		const christmas = await makes(dan, 'Christmas');
		await joins(jake, christmas);
		await as(dan.id, () => letCheckedPersonIn({ store: dan.store, api: peopleApi.defaultPeopleApi, userId: dan.id, workspaceId: christmas, subjectUserId: jake.id }));
		const again = await as(jake.id, () => adoptWorkspaceKeys({ store: jake.store, api: createBecomeDeviceApi(), userId: jake.id, workspaceIds: [christmas] }));
		assert.deepEqual(again.opened, [christmas]);
	});

	it("a key sealed by someone Jake never checked doesn't open, even from an admin of the workspace", async () => {
		const { dan, jake, w } = await family();
		const eve = await account('Eve');
		await joins(eve, w, 'ADMIN');
		// Eve is let in properly, then lets Jake in herself, skipping the check: the server allows it
		// (she may let people in, and wrote her own trust row), but Jake's device never checked her.
		await check(dan, eve, w);
		await as(eve.id, () => adoptWorkspaceKeys({ store: eve.store, api: createBecomeDeviceApi(), userId: eve.id, workspaceIds: [w] }));
		const jakeKey = fromBase64Url((await as(eve.id, () => peopleApi.readPersonKeys(jake.id, w))).identityPublicKey);
		await as(eve.id, () => letPersonIn({ store: eve.store, api: peopleApi.defaultPeopleApi, userId: eve.id, workspaceId: w, subjectUserId: jake.id, checkedIdentityKey: jakeKey }));
		const adopted = await as(jake.id, () => adoptWorkspaceKeys({ store: jake.store, api: createBecomeDeviceApi(), userId: jake.id, workspaceIds: [w] }));
		assert.deepEqual(adopted, { opened: [], failed: [w] });
		assert.equal(await opensHere(jake, w), null);
		assert.equal(await prisma.e2eeWorkspaceKey.count({ where: { workspaceId: w, userId: jake.id, recipient: 'recovery' } }), 0, 'and no recovery copy made from it');
	});

	it('a server showing a different identity than the check handed over ends it as a mismatch, with nothing recorded', async () => {
		const { dan, jake, w } = await family();
		const lying = { ...peopleApi.defaultPeopleApi, readPersonKeys: async (userId, workspaceId) => ({ ...(await peopleApi.readPersonKeys(userId, workspaceId)), identityPublicKey: toBase64Url(randomBytes(32)) }) };
		const { joiner, holder } = await check(dan, jake, w, { jakeApi: lying });
		assert.deepEqual(joiner.getSnapshot().state, { stage: 'ended', reason: 'mismatch' });
		assert.notEqual(holder.getSnapshot().state.stage, 'done');
		assert.equal(await prisma.e2eePersonTrust.count({ where: { userId: jake.id } }), 0);
		assert.equal(await prisma.e2eeAdmission.count({ where: { workspaceId: w, userId: jake.id } }), 0, 'never let in: Jake never said done');
	});

	it("a device slipped into the person's list stops the letting in: nothing is sealed to it, or to anyone", async () => {
		const { dan, jake, w } = await family();
		const stranger = await account('Mallory');
		await makes(stranger, 'Elsewhere');
		const strangerDevice = await prisma.e2eeDevice.findFirst({ where: { userId: stranger.id } });
		const withExtra = {
			...peopleApi.defaultPeopleApi,
			readPersonKeys: async (userId, workspaceId) => {
				const real = await peopleApi.readPersonKeys(userId, workspaceId);
				if (!real.devices) return real;
				return { ...real, devices: [...real.devices, { deviceKeyId: strangerDevice.keyId, devicePublicKeys: toBase64Url(strangerDevice.encodedPublicKeys), deviceSignature: toBase64Url(strangerDevice.signature) }] };
			},
		};
		const { holder } = await check(dan, jake, w, { danApi: withExtra });
		assert.deepEqual(holder.getSnapshot().state, { stage: 'ended', reason: 'failed' });
		assert.equal(await prisma.e2eeAdmission.count({ where: { workspaceId: w, userId: jake.id } }), 0);
		// The check still counts: Dan recorded Jake before letting him in failed, so the next try is quick.
		await as(dan.id, () => letCheckedPersonIn({ store: dan.store, api: peopleApi.defaultPeopleApi, userId: dan.id, workspaceId: w, subjectUserId: jake.id }));
		assert.equal(await prisma.e2eeAdmission.count({ where: { workspaceId: w, userId: jake.id } }), 1);
	});

	it("the holder's side too: a server showing a different identity for the person ends it as a mismatch, nobody let in", async () => {
		const { dan, jake, w } = await family();
		const lying = { ...peopleApi.defaultPeopleApi, readPersonKeys: async (userId, workspaceId) => ({ ...(await peopleApi.readPersonKeys(userId, workspaceId)), identityPublicKey: toBase64Url(randomBytes(32)) }) };
		const { holder } = await check(dan, jake, w, { danApi: lying });
		assert.deepEqual(holder.getSnapshot().state, { stage: 'ended', reason: 'mismatch' });
		assert.equal(await prisma.e2eePersonTrust.count({ where: { userId: dan.id } }), 0);
		assert.equal(await prisma.e2eeAdmission.count({ where: { workspaceId: w, userId: jake.id } }), 0);
		// And letting in by itself holds the key it was given against the server's the same way.
		const realKey = fromBase64Url((await as(dan.id, () => peopleApi.readPersonKeys(jake.id, w))).identityPublicKey);
		await assert.rejects(as(dan.id, () => letPersonIn({ store: dan.store, api: lying, userId: dan.id, workspaceId: w, subjectUserId: jake.id, checkedIdentityKey: realKey })), /different identity/);
		assert.equal(await prisma.e2eeAdmission.count({ where: { workspaceId: w, userId: jake.id } }), 0);
	});

	it('someone never checked can only be let in with the pictures', async () => {
		const { dan, jake, w } = await family();
		await assert.rejects(as(dan.id, () => letCheckedPersonIn({ store: dan.store, api: peopleApi.defaultPeopleApi, userId: dan.id, workspaceId: w, subjectUserId: jake.id })), NotCheckedError);
	});

	it("a person's first recovery copy: only with a key given to them, under their current phrase, never over another", async () => {
		const { dan, jake, w } = await family();
		const add = (body) => as(jake.id, () => peopleApi.addRecoveryCopy(w, body));
		const code = async (promise) => promise.then(() => 'ok', (error) => error.code || error.message);
		assert.equal(await code(add({ epoch: 0, wrapped: toBase64Url(randomBytes(60)), recoveryGeneration: 0 })), 'E2EE_NOT_CHECKED_IN', 'not let in yet');
		await check(dan, jake, w);
		assert.equal(await code(add({ epoch: 1, wrapped: toBase64Url(randomBytes(60)), recoveryGeneration: 0 })), 'E2EE_NO_KEY', 'an epoch nobody gave them');
		assert.equal(await code(add({ epoch: 0, wrapped: toBase64Url(randomBytes(60)), recoveryGeneration: 4 })), 'E2EE_RECOVERY_CHANGED', 'an old phrase');
		assert.equal(await code(add({ epoch: 0, wrapped: toBase64Url(randomBytes(60)), recoveryGeneration: 0 })), 'ok');
		const first = await prisma.e2eeWorkspaceKey.findFirst({ where: { workspaceId: w, userId: jake.id, recipient: 'recovery' } });
		assert.equal(await code(add({ epoch: 0, wrapped: toBase64Url(randomBytes(60)), recoveryGeneration: 0 })), 'ok');
		const still = await prisma.e2eeWorkspaceKey.findFirst({ where: { workspaceId: w, userId: jake.id, recipient: 'recovery' } });
		assert.deepEqual(Buffer.from(still.wrapped), Buffer.from(first.wrapped), 'never written over');
		const stranger = await account('Stranger');
		assert.equal(await code(as(stranger.id, () => peopleApi.addRecoveryCopy(w, { epoch: 0, wrapped: toBase64Url(randomBytes(60)), recoveryGeneration: 0 }))), 'FORBIDDEN');
	});
});
