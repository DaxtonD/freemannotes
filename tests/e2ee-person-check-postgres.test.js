'use strict';

// Checking a person in to an encrypted workspace, on a REAL PostgreSQL (plan decision 66, step 3):
// the check between two people through the real routes (server/e2eePeopleRouter.js), the trust each
// side records, the admission that carries the key, who's told, and a check stopping the moment either
// side can't take part any more.
//
// Skipped unless E2EE_TEST_DATABASE_URL names a THROWAWAY database with the migrations applied. It
// creates and deletes people and workspaces, so never point it at a real one. See
// tests/encrypted-relay-postgres.test.js for how to start one.

process.env.AUTH_JWT_SECRET = 'only-for-tests-0123456789abcdef0123456789';
process.env.APP_URL = 'https://notes.test';

require('ts-node/register/transpile-only');

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { randomUUID, randomBytes } = require('node:crypto');
const identityKeys = require('../src/core/crypto/identityKeys.ts');
const deviceKeys = require('../src/core/crypto/deviceKeys.ts');
const { admissionMessage, trustMessage } = require('../server/e2eeAdmission');
const { isCheckedIn } = require('../server/e2eePeople');
const { listPairingRequests, acceptPairing } = require('../server/e2eePairing');
const { removeWorkspaceMember, changeWorkspaceMemberRole } = require('../server/workspaceMembers');
const { revokeOwnDevice } = require('../server/e2eeKeys');
const { createE2eePeopleRouter } = require('../server/e2eePeopleRouter');
const { createPeopleNotices } = require('../server/e2eePeopleNotices');

const url = process.env.E2EE_TEST_DATABASE_URL;
const b64 = (bytes) => Buffer.from(bytes).toString('base64url');

describe('checking a person in, on PostgreSQL', { skip: !url && 'set E2EE_TEST_DATABASE_URL to a throwaway database' }, () => {
	let prisma;
	const createdUsers = [];
	const createdWorkspaces = [];
	let told;
	let woken;
	let router;

	before(() => {
		const { PrismaClient } = require('@prisma/client');
		prisma = new PrismaClient({ datasources: { db: { url } } });
		told = [];
		woken = [];
		const notices = {};
		for (const name of ['waiting', 'checkStarted', 'nudged', 'admitted']) notices[name] = async (event) => { told.push({ name, ...event }); };
		router = createE2eePeopleRouter({ prisma, notices, onPeopleChanged: (userIds, workspaceId) => woken.push({ userIds, workspaceId }) });
	});

	after(async () => {
		if (!prisma) return;
		await prisma.workspace.deleteMany({ where: { id: { in: createdWorkspaces } } });
		await prisma.user.deleteMany({ where: { id: { in: createdUsers } } });
		await prisma.$disconnect();
	});

	function route({ method = 'POST', url: reqUrl, body, as, headers = {} }) {
		return new Promise((resolve) => {
			const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
			Object.assign(req, {
				method,
				url: reqUrl,
				auth: as ? { userId: as } : undefined,
				socket: { remoteAddress: '203.0.115.9' },
				headers: { host: 'notes.test', origin: 'http://notes.test', ...headers },
			});
			const res = {
				headersSent: false,
				setHeader() {},
				getHeader() {},
				writeHead(status) { this.statusCode = status; this.headersSent = true; },
				end(text) { resolve({ status: this.statusCode, body: text ? JSON.parse(text) : null }); },
			};
			assert.equal(router(req, res), true, `${reqUrl} is the people router's`);
		});
	}

	/** Someone with a real identity and one real device. */
	async function person(name) {
		const id = randomUUID();
		await prisma.user.create({ data: { id, email: `${name.toLowerCase()}-${id.slice(0, 8)}@example.com`, name, passwordHash: 'x' } });
		createdUsers.push(id);
		const identity = await identityKeys.generateIdentityKey();
		await prisma.e2eeIdentity.create({ data: { userId: id, identityPublicKey: Buffer.from(identity.publicKey), identityWrapped: randomBytes(80), recoveryKit: randomBytes(80) } });
		const device = await addDevice(id, identity);
		return { id, identity, device };
	}

	async function addDevice(userId, identity) {
		const keys = await deviceKeys.generateDeviceKeys();
		const keyId = Buffer.from(keys.keyId).toString('hex');
		const signature = await identityKeys.signDeviceKeys(identity, userId, keys.encoded);
		await prisma.e2eeDevice.create({ data: { userId, keyId, appDeviceId: `app-${keyId.slice(0, 6)}`, encodedPublicKeys: Buffer.from(keys.encoded), signature: Buffer.from(signature) } });
		return keyId;
	}

	async function encryptedWorkspace(owner, name = 'Family') {
		const id = randomUUID();
		await prisma.workspace.create({ data: { id, name, ownerUserId: owner.id, encrypted: true } });
		createdWorkspaces.push(id);
		await prisma.workspaceMember.create({ data: { userId: owner.id, workspaceId: id, role: 'OWNER' } });
		await holdKey(id, owner.id);
		return id;
	}

	const holdKey = (workspaceId, userId) => prisma.e2eeWorkspaceKey.create({ data: { workspaceId, userId, recipient: 'recovery', wrapped: randomBytes(64), senderUserId: userId } });
	const join = (workspaceId, who, role = 'EDITOR') => prisma.workspaceMember.create({ data: { userId: who.id, workspaceId, role } });

	/** Dan's encrypted Family, and Jake waiting in it. */
	async function family() {
		const dan = await person('Dan');
		const jake = await person('Jake');
		const w = await encryptedWorkspace(dan);
		await join(w, jake);
		return { dan, jake, w };
	}

	const identityOf = async (who) => Buffer.from((await prisma.e2eeIdentity.findUnique({ where: { userId: who.id } })).identityPublicKey);

	async function trustBody(writer, subject, w) {
		const key = await identityOf(subject);
		return { subjectUserId: subject.id, workspaceId: w, subjectIdentityKey: b64(key), signature: b64(await identityKeys.signAs(writer.identity, 'person-trust', trustMessage(writer.id, subject.id, key))) };
	}

	async function admissionBody(admitter, subject, w, { deviceKeyIds = [subject.device], epoch = 0 } = {}) {
		const key = await identityOf(subject);
		return {
			subjectUserId: subject.id,
			identityKey: b64(key),
			signature: b64(await identityKeys.signAs(admitter.identity, 'admission', admissionMessage(w, subject.id, key))),
			wraps: deviceKeyIds.map((deviceKeyId) => ({ deviceKeyId, epoch, wrapped: b64(randomBytes(1200)) })),
		};
	}

	/** Dan answers Jake's open check, and the check runs up to both confirms. */
	async function checkUpToConfirms({ dan, jake, w }) {
		const opened = await route({ url: '/api/e2ee/people/checks', as: jake.id, body: { workspaceId: w, appDeviceId: 'jake-phone' } });
		assert.equal(opened.status, 201, JSON.stringify(opened.body));
		const accepted = await route({ url: `/api/e2ee/people/checks/${opened.body.sessionId}/accept`, as: dan.id, body: { deviceKeyId: dan.device } });
		assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
		const s = { id: opened.body.sessionId, joiner: opened.body.token, holder: accepted.body.token };
		const send = (side, type, bytes) => route({ url: `/api/e2ee/people/checks/${s.id}/messages`, as: side === 'joiner' ? jake.id : dan.id, body: { token: s[side], type, body: bytes === undefined ? undefined : b64(bytes) } });
		for (const [side, type, size] of [['joiner', 'commit', 32], ['holder', 'key', 32], ['joiner', 'reveal', 1216], ['holder', 'encapsulation', 1088], ['joiner', 'confirm', 32], ['holder', 'confirm', 32]]) {
			const sent = await send(side, type, randomBytes(size));
			assert.equal(sent.status, 201, `${side} ${type}: ${JSON.stringify(sent.body)}`);
		}
		return { s, send, opened, accepted };
	}

	// ── the whole way through ─────────────────────────────────────────────────

	it('a whole check through the routes: waiting, answered, pictures, hand-overs both ways, trust, and in', async () => {
		const { dan, jake, w } = await family();
		told.length = 0;

		const opened = await route({ url: '/api/e2ee/people/checks', as: jake.id, body: { workspaceId: w, appDeviceId: 'jake-phone', label: 'Pixel' } });
		assert.equal(opened.status, 201, JSON.stringify(opened.body));

		// Dan's bell: Jake, waiting, with his panel open.
		const waiting = await route({ method: 'GET', url: '/api/e2ee/people/awaiting', as: dan.id });
		assert.equal(waiting.status, 200);
		const jakeThere = waiting.body.people.find((row) => row.userId === jake.id);
		assert.deepEqual({ ...jakeThere, joinedAt: undefined }, {
			workspaceId: w, workspaceName: 'Family', userId: jake.id, name: 'Jake', email: jakeThere.email,
			joinedAt: undefined, hasIdentity: true, checkedBefore: false, openCheckId: opened.body.sessionId,
		});
		const facts = await route({ method: 'GET', url: `/api/e2ee/people/${jake.id}/facts?workspace=${w}`, as: dan.id });
		assert.equal(facts.status, 200);
		assert.equal(facts.body.shared, 'never');

		// Each can look the other's identity key up; only Dan sees Jake's devices (he'll seal the key to them).
		const jakeKeys = await route({ method: 'GET', url: `/api/e2ee/people/${jake.id}?workspace=${w}`, as: dan.id });
		assert.equal(jakeKeys.body.identityPublicKey, b64(await identityOf(jake)));
		assert.deepEqual(jakeKeys.body.devices.map((device) => device.deviceKeyId), [jake.device]);
		const danKeys = await route({ method: 'GET', url: `/api/e2ee/people/${dan.id}?workspace=${w}`, as: jake.id });
		assert.equal(danKeys.body.identityPublicKey, b64(await identityOf(dan)));
		assert.equal(danKeys.body.devices, undefined);

		const accepted = await route({ url: `/api/e2ee/people/checks/${opened.body.sessionId}/accept`, as: dan.id, body: { deviceKeyId: dan.device } });
		assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
		assert.deepEqual(accepted.body.session, { sessionId: opened.body.sessionId, purpose: 'person', keyHolderUserId: dan.id, joinerUserId: jake.id });
		assert.ok(told.some((event) => event.name === 'checkStarted' && event.joinerUserId === jake.id && event.holderUserId === dan.id));

		// Jake reads who answered: that's what his commitment binds.
		const read = await route({ method: 'GET', url: `/api/e2ee/people/checks/${opened.body.sessionId}/messages`, as: jake.id, headers: { 'x-pairing-token': opened.body.token } });
		assert.equal(read.body.status, 'answering');
		assert.deepEqual(read.body.session, accepted.body.session);

		const s = { id: opened.body.sessionId, joiner: opened.body.token, holder: accepted.body.token };
		const send = (side, type, bytes) => route({ url: `/api/e2ee/people/checks/${s.id}/messages`, as: side === 'joiner' ? jake.id : dan.id, body: { token: s[side], type, body: bytes === undefined ? undefined : b64(bytes) } });
		assert.equal((await send('holder', 'key', randomBytes(32))).status, 409, 'the joiner commits first');
		for (const [side, type, size] of [['joiner', 'commit', 32], ['holder', 'key', 32], ['joiner', 'reveal', 1216], ['holder', 'encapsulation', 1088], ['holder', 'confirm', 32], ['joiner', 'confirm', 32]]) {
			assert.equal((await send(side, type, randomBytes(size))).status, 201, `${side} ${type}`);
		}
		assert.equal((await send('joiner', 'done')).status, 409, 'not before both hand-overs');
		assert.equal((await send('joiner', 'handover', randomBytes(120))).status, 201);
		assert.equal((await send('holder', 'handover', randomBytes(120))).status, 201);

		// Each records the other, then Dan lets Jake in.
		assert.deepEqual((await route({ url: '/api/e2ee/people/trust', as: dan.id, body: await trustBody(dan, jake, w) })).body, { created: true });
		assert.deepEqual((await route({ url: '/api/e2ee/people/trust', as: jake.id, body: await trustBody(jake, dan, w) })).body, { created: true });
		const admitted = await route({ url: `/api/workspaces/${w}/e2ee-admissions`, as: dan.id, body: await admissionBody(dan, jake, w) });
		assert.equal(admitted.status, 201, JSON.stringify(admitted.body));
		assert.ok(told.some((event) => event.name === 'admitted' && event.subjectUserId === jake.id && event.admitterUserId === dan.id));
		const joinerDone = await send('joiner', 'done');
		assert.deepEqual([joinerDone.status, joinerDone.body.status], [201, 'answering'], 'not over until the holder says so');
		assert.equal((await send('joiner', 'handover', randomBytes(120))).status, 409);
		const holderDone = await send('holder', 'done');
		assert.deepEqual([holderDone.status, holderDone.body.status], [201, 'done'], 'the holder has the last word');

		assert.equal(await isCheckedIn(prisma, { userId: jake.id, workspaceId: w }), true);
		const copy = await prisma.e2eeWorkspaceKey.findFirst({ where: { workspaceId: w, userId: jake.id } });
		assert.deepEqual({ recipient: copy.recipient, sender: copy.senderUserId }, { recipient: jake.device, sender: dan.id });
		const admission = await prisma.e2eeAdmission.findUnique({ where: { workspaceId_userId: { workspaceId: w, userId: jake.id } } });
		assert.equal(admission.admittedByUserId, dan.id);
		assert.ok(!(await route({ method: 'GET', url: '/api/e2ee/people/awaiting', as: dan.id })).body.people.some((row) => row.userId === jake.id));
		const jakeNow = await route({ method: 'GET', url: `/api/e2ee/people/${jake.id}?workspace=${w}`, as: dan.id });
		assert.equal(jakeNow.body.devices, undefined, 'in now: nothing more to seal to');
		const trust = await route({ method: 'GET', url: '/api/e2ee/people/trust', as: jake.id });
		assert.deepEqual(trust.body.trust.map((row) => row.subjectUserId), [dan.id]);
	});

	// ── letting someone in ────────────────────────────────────────────────────

	describe('an admission', () => {
		const admit = (as, w, body) => route({ url: `/api/workspaces/${w}/e2ee-admissions`, as: as.id, body });
		const nothingKept = async (w, who) => {
			assert.equal(await prisma.e2eeAdmission.count({ where: { workspaceId: w, userId: who.id } }), 0);
			assert.equal(await prisma.e2eeWorkspaceKey.count({ where: { workspaceId: w, userId: who.id } }), 0);
		};

		it('needs a check first, with the key they have now', async () => {
			const { dan, jake, w } = await family();
			assert.equal((await admit(dan, w, await admissionBody(dan, jake, w))).body.code, 'E2EE_NOT_CHECKED');
			await route({ url: '/api/e2ee/people/trust', as: dan.id, body: await trustBody(dan, jake, w) });
			// Jake starts over: a new key, a stranger again.
			const fresh = await identityKeys.generateIdentityKey();
			await prisma.e2eeIdentity.update({ where: { userId: jake.id }, data: { identityPublicKey: Buffer.from(fresh.publicKey) } });
			const stale = await admissionBody(dan, jake, w);
			assert.equal((await admit(dan, w, stale)).body.code, 'E2EE_NOT_CHECKED', 'the trust row is for the old key');
			stale.identityKey = b64(randomBytes(32));
			assert.equal((await admit(dan, w, stale)).body.code, 'E2EE_IDENTITY_CHANGED');
			await nothingKept(w, jake);
		});

		it('is signed by the admitter, and seals only to their own live devices, at an epoch that exists', async () => {
			const { dan, jake, w } = await family();
			await route({ url: '/api/e2ee/people/trust', as: dan.id, body: await trustBody(dan, jake, w) });
			const forged = await admissionBody(dan, jake, w);
			forged.signature = b64(await identityKeys.signAs(jake.identity, 'admission', admissionMessage(w, jake.id, await identityOf(jake))));
			assert.equal((await admit(dan, w, forged)).body.code, 'E2EE_BAD_SIGNATURE');
			const otherWorkspace = await admissionBody(dan, jake, w);
			otherWorkspace.signature = b64(await identityKeys.signAs(dan.identity, 'admission', admissionMessage(randomUUID(), jake.id, await identityOf(jake))));
			assert.equal((await admit(dan, w, otherWorkspace)).body.code, 'E2EE_BAD_SIGNATURE', 'signed for another workspace');
			assert.equal((await admit(dan, w, await admissionBody(dan, jake, w, { deviceKeyIds: [dan.device] }))).body.code, 'E2EE_NOT_THEIR_DEVICE');
			const spare = await addDevice(jake.id, jake.identity);
			await prisma.e2eeDevice.update({ where: { userId_keyId: { userId: jake.id, keyId: spare } }, data: { revokedAt: new Date() } });
			assert.equal((await admit(dan, w, await admissionBody(dan, jake, w, { deviceKeyIds: [jake.device, spare] }))).body.code, 'E2EE_NOT_THEIR_DEVICE', 'a removed device');
			assert.equal((await admit(dan, w, await admissionBody(dan, jake, w, { epoch: 3 }))).body.code, 'E2EE_NO_KEY');
			const twice = await admissionBody(dan, jake, w);
			twice.wraps.push(twice.wraps[0]);
			assert.equal((await admit(dan, w, twice)).status, 400);
			await nothingKept(w, jake);
		});

		it('comes only from an owner or admin holding the key, for someone still waiting', async () => {
			const { dan, jake, w } = await family();
			const eve = await person('Eve');
			await join(w, eve, 'EDITOR');
			await holdKey(w, eve.id);
			await route({ url: '/api/e2ee/people/trust', as: eve.id, body: await trustBody(eve, jake, w) });
			assert.equal((await admit(eve, w, await admissionBody(eve, jake, w))).body.code, 'E2EE_CANT_CHECK', 'an editor, even holding the key');
			const stranger = await person('Stranger');
			assert.equal((await admit(stranger, w, await admissionBody(stranger, jake, w))).status, 403);
			const waitingAdmin = await person('Ann');
			await join(w, waitingAdmin, 'ADMIN');
			assert.equal((await admit(waitingAdmin, w, await admissionBody(waitingAdmin, jake, w))).body.code, 'E2EE_CANT_CHECK', 'an admin not checked in yet');
			await nothingKept(w, jake);

			await route({ url: '/api/e2ee/people/trust', as: dan.id, body: await trustBody(dan, jake, w) });
			assert.equal((await admit(dan, w, await admissionBody(dan, jake, w))).status, 201);
			assert.equal((await admit(dan, w, await admissionBody(dan, jake, w))).body.code, 'E2EE_NOT_WAITING', 'already in');
			assert.equal((await admit(dan, w, await admissionBody(dan, dan, w))).body.code, 'E2EE_NOT_WAITING', 'yourself');
		});

		it('someone checked before joins another workspace: let in with no check, and the bell says so', async () => {
			const { dan, jake, w } = await family();
			await route({ url: '/api/e2ee/people/trust', as: dan.id, body: await trustBody(dan, jake, w) });
			const christmas = await encryptedWorkspace(dan, 'Christmas');
			await join(christmas, jake);
			const row = (await route({ method: 'GET', url: '/api/e2ee/people/awaiting', as: dan.id })).body.people.find((r) => r.workspaceId === christmas);
			assert.equal(row.checkedBefore, true);
			assert.equal((await admit(dan, christmas, await admissionBody(dan, jake, christmas))).status, 201);
			assert.equal(await isCheckedIn(prisma, { userId: jake.id, workspaceId: christmas }), true);
		});

		it('ends a check the panel had open and nobody answered', async () => {
			const { dan, jake, w } = await family();
			const opened = await route({ url: '/api/e2ee/people/checks', as: jake.id, body: { workspaceId: w } });
			await route({ url: '/api/e2ee/people/trust', as: dan.id, body: await trustBody(dan, jake, w) });
			assert.equal((await admit(dan, w, await admissionBody(dan, jake, w))).status, 201);
			assert.equal(await prisma.e2eePairingSession.count({ where: { id: opened.body.sessionId } }), 0);
		});

		it("let in, and their only device removed before it opened anything: waiting again, and let in again with no check", async () => {
			const { dan, jake, w } = await family();
			await route({ url: '/api/e2ee/people/trust', as: dan.id, body: await trustBody(dan, jake, w) });
			assert.equal((await admit(dan, w, await admissionBody(dan, jake, w))).status, 201);
			await revoke(jake, jake.device);
			await nothingKept(w, jake);
			const row = (await route({ method: 'GET', url: '/api/e2ee/people/awaiting', as: dan.id })).body.people.find((r) => r.workspaceId === w && r.userId === jake.id);
			assert.equal(row?.checkedBefore, true, "back in Dan's bell, as someone he's checked before");
			const phone = await addDevice(jake.id, jake.identity);
			assert.equal((await admit(dan, w, await admissionBody(dan, jake, w, { deviceKeyIds: [phone] }))).status, 201);
		});
	});

	async function revoke(who, deviceKeyId) {
		const { signDeviceRemoval } = require('../src/core/crypto/deviceRemovalSignature.ts');
		const signature = Buffer.from(await signDeviceRemoval(who.identity, { userId: who.id, deviceKeyId })).toString('base64url');
		return revokeOwnDevice(prisma, { userId: who.id, keyId: deviceKeyId, raw: { signature } });
	}

	it("a check stops when the device answering it is removed, and only that device's", async () => {
		const world = await family();
		const { s, send } = await checkUpToConfirms(world);
		await revoke(world.dan, world.dan.device);
		const row = await prisma.e2eePairingSession.findUnique({ where: { id: s.id } });
		assert.deepEqual({ status: row.status, reason: row.abortReason }, { status: 'aborted', reason: 'access-changed' });
		assert.equal((await send('joiner', 'handover', randomBytes(120))).body.code, 'E2EE_CHECK_ACCESS_CHANGED');
	});

	// ── trust and lookups ─────────────────────────────────────────────────────

	describe('trust, and looking someone up', () => {
		it('trust is written only between two people in the same encrypted workspace, about their current key, signed by the writer', async () => {
			const { dan, jake, w } = await family();
			const stranger = await person('Stranger');
			assert.equal((await route({ url: '/api/e2ee/people/trust', as: dan.id, body: await trustBody(dan, stranger, w) })).status, 404);
			const wrongKey = await trustBody(dan, jake, w);
			wrongKey.subjectIdentityKey = b64(randomBytes(32));
			assert.equal((await route({ url: '/api/e2ee/people/trust', as: dan.id, body: wrongKey })).body.code, 'E2EE_IDENTITY_CHANGED');
			assert.equal((await route({ url: '/api/e2ee/people/trust', as: dan.id, body: { ...(await trustBody(dan, jake, w)), subjectUserId: dan.id } })).status, 400, 'yourself');
			const forged = await trustBody(dan, jake, w);
			forged.signature = b64(await identityKeys.signAs(jake.identity, 'person-trust', trustMessage(dan.id, jake.id, await identityOf(jake))));
			assert.equal((await route({ url: '/api/e2ee/people/trust', as: dan.id, body: forged })).body.code, 'E2EE_BAD_SIGNATURE');
			assert.equal(await prisma.e2eePersonTrust.count({ where: { userId: dan.id } }), 0);
			const good = await trustBody(dan, jake, w);
			assert.deepEqual((await route({ url: '/api/e2ee/people/trust', as: dan.id, body: good })).body, { created: true });
			assert.deepEqual((await route({ url: '/api/e2ee/people/trust', as: dan.id, body: good })).body, { created: false });
		});

		it("someone you share no workspace with, or a workspace you aren't in, is not found", async () => {
			const { dan, jake, w } = await family();
			const stranger = await person('Stranger');
			assert.equal((await route({ method: 'GET', url: `/api/e2ee/people/${jake.id}?workspace=${w}`, as: stranger.id })).status, 404);
			assert.equal((await route({ method: 'GET', url: `/api/e2ee/people/${stranger.id}?workspace=${w}`, as: dan.id })).status, 404);
			assert.equal((await route({ method: 'GET', url: `/api/e2ee/people/${jake.id}/facts?workspace=${w}`, as: stranger.id })).status, 404);
			assert.equal((await route({ method: 'GET', url: '/api/e2ee/people/awaiting', as: stranger.id })).body.people.length, 0);
			// Nobody waits for an editor, even one holding the key, or for an admin not checked in yet.
			const ed = await person('Ed');
			await join(w, ed);
			await holdKey(w, ed.id);
			assert.deepEqual((await route({ method: 'GET', url: '/api/e2ee/people/awaiting', as: ed.id })).body.people, []);
			const ann = await person('Ann');
			await join(w, ann, 'ADMIN');
			assert.deepEqual((await route({ method: 'GET', url: '/api/e2ee/people/awaiting', as: ann.id })).body.people, []);
			// An editor in the workspace sees Jake's identity key but not his devices or the facts.
			const eve = await person('Eve');
			await join(w, eve);
			await holdKey(w, eve.id);
			const seen = await route({ method: 'GET', url: `/api/e2ee/people/${jake.id}?workspace=${w}`, as: eve.id });
			assert.ok(seen.body.identityPublicKey);
			assert.equal(seen.body.devices, undefined);
			assert.equal((await route({ method: 'GET', url: `/api/e2ee/people/${jake.id}/facts?workspace=${w}`, as: eve.id })).status, 404);
		});
	});

	// ── who may take part, and for how long ───────────────────────────────────

	describe('a check', () => {
		it('is opened only by someone waiting, with keys on this device, in an encrypted workspace that is not locked', async () => {
			const { dan, jake, w } = await family();
			const open = (who, workspaceId) => route({ url: '/api/e2ee/people/checks', as: who.id, body: { workspaceId } });
			assert.equal((await open(await person('Stranger'), w)).status, 403);
			assert.equal((await open(dan, w)).body.code, 'E2EE_ALREADY_CHECKED_IN');
			const plain = randomUUID();
			await prisma.workspace.create({ data: { id: plain, name: 'Recipes', ownerUserId: dan.id } });
			createdWorkspaces.push(plain);
			await join(plain, jake);
			assert.equal((await open(jake, plain)).body.code, 'WORKSPACE_NOT_ENCRYPTED');
			const sam = await person('Sam');
			await prisma.e2eeDevice.deleteMany({ where: { userId: sam.id } });
			await prisma.e2eeIdentity.delete({ where: { userId: sam.id } });
			await join(w, sam);
			assert.equal((await open(sam, w)).body.code, 'E2EE_NO_IDENTITY');

			// Opening another ends the first, for whoever was answering it too.
			const first = await open(jake, w);
			const second = await open(jake, w);
			assert.equal(second.status, 201);
			const old = await prisma.e2eePairingSession.findUnique({ where: { id: first.body.sessionId } });
			assert.deepEqual({ status: old.status, reason: old.abortReason }, { status: 'aborted', reason: 'cancelled' });
		});

		it('is answered only by an owner or admin holding the key, never the person, and only by one', async () => {
			const { dan, jake, w } = await family();
			const eve = await person('Eve');
			await join(w, eve, 'EDITOR');
			await holdKey(w, eve.id);
			const sam = await person('Sam');
			await join(w, sam, 'ADMIN');
			await holdKey(w, sam.id);
			const opened = await route({ url: '/api/e2ee/people/checks', as: jake.id, body: { workspaceId: w } });
			const answer = (who) => route({ url: `/api/e2ee/people/checks/${opened.body.sessionId}/accept`, as: who.id, body: { deviceKeyId: who.device } });
			assert.equal((await answer(eve)).body.code, 'E2EE_CANT_CHECK');
			assert.equal((await answer(await person('Stranger'))).body.code, 'E2EE_PAIRING_GONE', "someone outside it doesn't learn it exists");
			assert.equal((await answer(jake)).body.code, 'E2EE_PAIRING_FORBIDDEN', 'not your own');
			assert.equal((await route({ url: `/api/e2ee/people/checks/${opened.body.sessionId}/accept`, as: dan.id, body: { deviceKeyId: jake.device } })).body.code, 'E2EE_NOT_YOUR_DEVICE');
			assert.equal((await answer(dan)).status, 200);
			assert.equal((await answer(sam)).body.code, 'E2EE_PAIRING_TAKEN');
		});

		it('cannot be answered once the person is in by some other way', async () => {
			const { dan, jake, w } = await family();
			const opened = await route({ url: '/api/e2ee/people/checks', as: jake.id, body: { workspaceId: w } });
			await holdKey(w, jake.id);
			const answered = await route({ url: `/api/e2ee/people/checks/${opened.body.sessionId}/accept`, as: dan.id, body: { deviceKeyId: dan.device } });
			assert.equal(answered.body.code, 'E2EE_CHECK_ACCESS_CHANGED');
			assert.equal((await prisma.e2eePairingSession.findUnique({ where: { id: opened.body.sessionId } })).abortReason, 'access-changed');
		});

		it("a side is its token and its person: the other side's token, or the right token from the wrong account, is no side", async () => {
			const world = await family();
			const { s } = await checkUpToConfirms(world);
			const post = (as, token, type) => route({ url: `/api/e2ee/people/checks/${s.id}/messages`, as: as.id, body: { token, type, body: b64(randomBytes(120)) } });
			assert.equal((await post(world.jake, s.holder, 'handover')).body.code, 'E2EE_PAIRING_FORBIDDEN');
			assert.equal((await post(world.dan, s.joiner, 'handover')).body.code, 'E2EE_PAIRING_FORBIDDEN');
			const stranger = await person('Stranger');
			assert.equal((await post(stranger, s.joiner, 'handover')).body.code, 'E2EE_PAIRING_GONE');
		});

		it("never shows up as one of the joiner's own devices asking, and their own devices can't answer it", async () => {
			const { jake, w } = await family();
			const opened = await route({ url: '/api/e2ee/people/checks', as: jake.id, body: { workspaceId: w } });
			assert.deepEqual(await listPairingRequests({ prisma, userId: jake.id }), []);
			const other = await addDevice(jake.id, jake.identity);
			await assert.rejects(acceptPairing({ prisma, userId: jake.id, sessionId: opened.body.sessionId, deviceKeyId: other }), (err) => err.code === 'E2EE_PAIRING_GONE');
		});

		it('stops for both sides when the person is taken out mid-check', async () => {
			const world = await family();
			const { s, send } = await checkUpToConfirms(world);
			await removeWorkspaceMember(prisma, { workspaceId: world.w, userId: world.jake.id, actorUserId: world.dan.id });
			const row = await prisma.e2eePairingSession.findUnique({ where: { id: s.id } });
			assert.deepEqual({ status: row.status, reason: row.abortReason }, { status: 'aborted', reason: 'access-changed' });
			assert.equal(await prisma.e2eePairingMessage.count({ where: { sessionId: s.id } }), 0);
			assert.equal((await send('holder', 'handover', randomBytes(120))).body.code, 'E2EE_CHECK_ACCESS_CHANGED');
		});

		it('stops when the one answering stops being an admin, or has their account turned off', async () => {
			const dan = await person('Dan');
			const w = await encryptedWorkspace(dan);
			const sam = await person('Sam');
			await join(w, sam, 'ADMIN');
			await holdKey(w, sam.id);
			const jake = await person('Jake');
			await join(w, jake);
			const { s } = await checkUpToConfirms({ dan: sam, jake, w });
			await changeWorkspaceMemberRole(prisma, { workspaceId: w, userId: sam.id, fromRole: 'ADMIN', role: 'EDITOR' });
			assert.equal((await prisma.e2eePairingSession.findUnique({ where: { id: s.id } })).abortReason, 'access-changed');

			// Turned off: nothing told the check, so the next step finds out.
			const ann = await person('Ann');
			await join(w, ann, 'ADMIN');
			await holdKey(w, ann.id);
			const again = await checkUpToConfirms({ dan: ann, jake, w });
			await prisma.user.update({ where: { id: ann.id }, data: { disabled: true } });
			assert.equal((await again.send('joiner', 'handover', randomBytes(120))).body.code, 'E2EE_CHECK_ACCESS_CHANGED');
			const read = await route({ method: 'GET', url: `/api/e2ee/people/checks/${again.s.id}/messages`, as: jake.id, headers: { 'x-pairing-token': again.s.joiner } });
			assert.deepEqual({ status: read.body.status, reason: read.body.abortReason }, { status: 'aborted', reason: 'access-changed' });

			// The person's own account turned off mid-check: the one answering finds out at the next step.
			const lee = await person('Lee');
			await join(w, lee);
			const third = await checkUpToConfirms({ dan, jake: lee, w });
			await prisma.user.update({ where: { id: lee.id }, data: { disabled: true } });
			assert.equal((await third.send('holder', 'handover', randomBytes(120))).body.code, 'E2EE_CHECK_ACCESS_CHANGED');
		});

		it('ends from either side; "mismatch" says the pictures differed', async () => {
			const world = await family();
			const { s } = await checkUpToConfirms(world);
			const ended = await route({ url: `/api/e2ee/people/checks/${s.id}/abort`, as: world.dan.id, body: { token: s.holder, reason: 'mismatch' } });
			assert.deepEqual(ended.body, { status: 'aborted', abortReason: 'mismatch' });
		});
	});

	// ── asking them to open the app ───────────────────────────────────────────

	it('a nudge: only from someone who may check them in, only about someone waiting, a few times at most', async () => {
		const { dan, jake, w } = await family();
		told.length = 0;
		const nudge = (as, who) => route({ url: `/api/e2ee/people/${who.id}/nudge`, as: as.id, body: { workspaceId: w } });
		const eve = await person('Eve');
		await join(w, eve);
		await holdKey(w, eve.id);
		assert.equal((await nudge(eve, jake)).status, 404);
		assert.equal((await nudge(dan, eve)).status, 404, 'not waiting');
		for (let i = 0; i < 3; i += 1) assert.equal((await nudge(dan, jake)).status, 200);
		assert.equal((await nudge(dan, jake)).status, 429);
		assert.equal(told.filter((event) => event.name === 'nudged').length, 3);
	});

	// ── the routes' own rules ─────────────────────────────────────────────────

	it('signed in, from our own pages, the right method, and capped', async () => {
		const { dan, jake, w } = await family();
		assert.equal((await route({ method: 'GET', url: '/api/e2ee/people/awaiting' })).status, 401);
		assert.equal((await route({ url: '/api/e2ee/people/trust', as: dan.id, body: await trustBody(dan, jake, w), headers: { origin: 'https://evil.example' } })).status, 403);
		assert.equal((await route({ method: 'POST', url: '/api/e2ee/people/awaiting', as: dan.id, body: {} })).status, 405);
		assert.equal((await route({ method: 'GET', url: `/api/workspaces/${w}/e2ee-admissions`, as: dan.id })).status, 405);
		const huge = await admissionBody(dan, jake, w);
		huge.padding = 'A'.repeat(400 * 1024);
		assert.equal((await route({ url: `/api/workspaces/${w}/e2ee-admissions`, as: dan.id, body: huge })).status, 400);
		const bigTrust = await trustBody(dan, jake, w);
		bigTrust.padding = 'A'.repeat(5 * 1024);
		assert.equal((await route({ url: '/api/e2ee/people/trust', as: dan.id, body: bigTrust })).status, 400);
		assert.equal((await route({ method: 'GET', url: `/api/e2ee/people/not-a-uuid?workspace=${w}`, as: dan.id })).status, 400);
	});

	// ── who hears what ────────────────────────────────────────────────────────

	describe('who hears about it', () => {
		function recordingNotices() {
			const pushes = [];
			const activities = [];
			const wakes = [];
			const notices = createPeopleNotices({
				prisma,
				sendPushToUser: async (_db, userId, payload) => { pushes.push({ userId, ...payload }); },
				emitActivity: async (_db, payload) => { activities.push(payload); return 'a1'; },
				wake: (userIds, workspaceId, reason) => wakes.push({ userIds, workspaceId, reason }),
			});
			return { notices, pushes, activities, wakes };
		}

		it('someone joins: only the members who may check them in are buzzed, once', async () => {
			const { dan, jake, w } = await family();
			const eve = await person('Eve');
			await join(w, eve);
			await holdKey(w, eve.id);
			const { notices, pushes } = recordingNotices();
			await notices.waiting({ workspaceId: w, userId: jake.id });
			assert.deepEqual(pushes.map((p) => p.userId), [dan.id]);
			assert.match(pushes[0].title, /Jake is waiting to be checked in/);
			// Already in: accepting another invitation isn't news.
			await holdKey(w, jake.id);
			pushes.length = 0;
			await notices.waiting({ workspaceId: w, userId: jake.id });
			assert.deepEqual(pushes, []);
		});

		it("someone is let in: every other member gets the address in the inbox and a buzz, not the one who did it or the one let in", async () => {
			const { dan, jake, w } = await family();
			const eve = await person('Eve');
			await join(w, eve);
			await holdKey(w, eve.id);
			const { notices, pushes, activities } = recordingNotices();
			await notices.admitted({ workspaceId: w, admitterUserId: dan.id, subjectUserId: jake.id });
			const jakeEmail = (await prisma.user.findUnique({ where: { id: jake.id } })).email;
			assert.equal(activities.length, 1);
			assert.deepEqual(activities[0].targetUserIds, [eve.id]);
			assert.equal(activities[0].kind, 'encrypted_member_admitted');
			assert.equal(activities[0].snapshot.subjectAddress, jakeEmail);
			assert.deepEqual(pushes.map((p) => p.userId), [eve.id]);
			assert.match(pushes[0].body, new RegExp(`checked in ${jakeEmail.replace(/[.]/g, '\\.')} to Family`));
		});

		it('a check starts: the person is told who', async () => {
			const { dan, jake, w } = await family();
			const { notices, pushes } = recordingNotices();
			await notices.checkStarted({ workspaceId: w, joinerUserId: jake.id, holderUserId: dan.id });
			assert.deepEqual(pushes.map((p) => [p.userId, p.title]), [[jake.id, 'Dan is checking you in']]);
		});
	});
});
