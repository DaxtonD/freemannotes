'use strict';

// Other people in an encrypted workspace, on a REAL PostgreSQL (plan decision 66, step 1):
//   - the migration's rules: what a check between two people must say, trust and admission rows, and
//     an admission going with the membership it hangs off;
//   - how an account was made, recorded by each way of making one, and the backfill;
//   - the facts the check screen shows (server/e2eePeople.js): only to someone who may check people
//     in, only about a member waiting for it, and "shared" counting only what came before they joined.
//
// Skipped unless E2EE_TEST_DATABASE_URL names a THROWAWAY database with the migrations applied. It
// creates and deletes people and workspaces, so never point it at a real one. See
// tests/encrypted-relay-postgres.test.js for how to start one.

process.env.AUTH_JWT_SECRET = 'only-for-tests-0123456789abcdef0123456789';
process.env.AUTH_BCRYPT_ROUNDS = '4';
process.env.APP_URL = 'https://notes.test';
process.env.AUTH_ALLOW_REGISTER = 'true';

require('ts-node/register/transpile-only');

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const { randomUUID, randomBytes, createHash } = require('node:crypto');
const { checkFacts, mayCheckPeopleIn, awaitingCheck, isCheckedIn, isWaitingInEncrypted, mayHoldOwnKey } = require('../server/e2eePeople');
const { removeWorkspaceMember } = require('../server/workspaceMembers');
const { setUpIdentity } = require('../server/e2eeKeys');
const identityKeys = require('../src/core/crypto/identityKeys.ts');
const deviceKeys = require('../src/core/crypto/deviceKeys.ts');

const url = process.env.E2EE_TEST_DATABASE_URL;
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (n) => new Date(Date.now() - n * DAY);

describe('people in an encrypted workspace, on PostgreSQL', { skip: !url && 'set E2EE_TEST_DATABASE_URL to a throwaway database' }, () => {
	let prisma;
	const createdUsers = [];
	const createdWorkspaces = [];

	before(() => {
		const { PrismaClient } = require('@prisma/client');
		prisma = new PrismaClient({ datasources: { db: { url } } });
	});

	after(async () => {
		if (!prisma) return;
		await prisma.workspace.deleteMany({ where: { id: { in: createdWorkspaces } } });
		await prisma.user.deleteMany({ where: { id: { in: createdUsers } } });
		await prisma.$disconnect();
	});

	async function person(name, extra = {}) {
		const id = randomUUID();
		await prisma.user.create({ data: { id, email: `${name.toLowerCase()}-${id.slice(0, 8)}@example.com`, name, passwordHash: 'x', ...extra } });
		createdUsers.push(id);
		return id;
	}

	async function identity(userId, key = randomBytes(32)) {
		await prisma.e2eeIdentity.upsert({
			where: { userId },
			update: { identityPublicKey: key },
			create: { userId, identityPublicKey: key, identityWrapped: randomBytes(80), recoveryKit: randomBytes(80) },
		});
		return key;
	}

	async function workspace(ownerUserId, { encrypted = false, name = 'W' } = {}) {
		const id = randomUUID();
		await prisma.workspace.create({ data: { id, name: `${name} ${id.slice(0, 8)}`, ownerUserId, encrypted } });
		createdWorkspaces.push(id);
		await prisma.workspaceMember.create({ data: { userId: ownerUserId, workspaceId: id, role: 'OWNER' } });
		if (encrypted) await holdsKey(id, ownerUserId, ownerUserId);
		return id;
	}

	const join = (workspaceId, userId, role = 'EDITOR', createdAt = undefined) =>
		prisma.workspaceMember.create({ data: { userId, workspaceId, role, ...(createdAt !== undefined ? { createdAt } : {}) } });

	const holdsKey = (workspaceId, userId, senderUserId) =>
		prisma.e2eeWorkspaceKey.create({ data: { workspaceId, userId, recipient: 'recovery', wrapped: randomBytes(64), senderUserId } });

	const admit = (workspaceId, userId, admittedByUserId, identityKey = randomBytes(32)) =>
		prisma.e2eeAdmission.create({ data: { workspaceId, userId, identityKey, admittedByUserId, signature: randomBytes(66) } });

	/** Dan's encrypted Family, and Jake waiting in it, joined just now. */
	async function family() {
		const dan = await person('Dan');
		const jake = await person('Jake');
		await identity(dan);
		const jakeKey = await identity(jake);
		const w = await workspace(dan, { encrypted: true, name: 'Family' });
		await join(w, jake);
		return { dan, jake, jakeKey, w };
	}

	async function sharedNote({ from, to, status = 'ACCEPTED', respondedAt = daysAgo(30) }) {
		const w = await workspace(from, { name: 'Notes' });
		const docId = `${w}:${randomUUID()}`;
		await prisma.document.create({ data: { workspaceId: w, docId, state: Buffer.alloc(0), stateVector: Buffer.alloc(0) } });
		const target = await prisma.user.findUnique({ where: { id: to }, select: { email: true } });
		await prisma.noteShareInvitation.create({
			data: { docId, sourceWorkspaceId: w, sourceNoteId: docId.split(':')[1], inviterUserId: from, inviteeUserId: to, inviteeEmail: target.email, role: 'VIEWER', status, respondedAt },
		});
	}

	async function refused(promise, pattern) {
		await assert.rejects(promise, (err) => {
			assert.match(String(err.message), pattern);
			return true;
		});
	}

	// ── the migration ─────────────────────────────────────────────────────────

	describe('a check between two people', () => {
		const session = (data) => prisma.e2eePairingSession.create({
			data: { id: randomUUID(), joinerTokenHash: randomBytes(32), expiresAt: new Date(Date.now() + 600000), ...data },
		});

		it('names its workspace, and an own-device check names none', async () => {
			const { dan, jake, w } = await family();
			await session({ userId: jake, purpose: 'person', workspaceId: w });
			await refused(session({ userId: jake, purpose: 'person' }), /purpose_check/);
			await refused(session({ userId: dan, purpose: 'own-device', workspaceId: w }), /purpose_check/);
			await refused(session({ userId: dan, purpose: 'own-device', holderUserId: jake }), /purpose_check/);
		});

		it('is answered by someone else, and is never answering or done with nobody answering', async () => {
			const { dan, jake, w } = await family();
			await refused(session({ userId: jake, purpose: 'person', workspaceId: w, holderUserId: jake }), /purpose_check/);
			await refused(session({ userId: jake, purpose: 'person', workspaceId: w, status: 'answering' }), /purpose_check/);
			await refused(session({ userId: jake, purpose: 'person', workspaceId: w, status: 'done' }), /purpose_check/);
			await session({ userId: jake, purpose: 'person', workspaceId: w, status: 'answering', holderUserId: dan, holderTokenHash: randomBytes(32) });
			await session({ userId: jake, purpose: 'person', workspaceId: w, status: 'aborted', abortReason: 'access-changed' });
		});

		it('goes with its workspace', async () => {
			const { jake, w } = await family();
			const row = await session({ userId: jake, purpose: 'person', workspaceId: w });
			await prisma.workspace.delete({ where: { id: w } });
			assert.equal(await prisma.e2eePairingSession.findUnique({ where: { id: row.id } }), null);
		});
	});

	describe('trust between two people', () => {
		const trust = (data) => prisma.e2eePersonTrust.create({ data: { subjectIdentityKey: randomBytes(32), signature: randomBytes(66), ...data } });

		it('is about someone else, with a 32-byte key and a 66-byte signature', async () => {
			const { dan, jake } = await family();
			await refused(trust({ userId: dan, subjectUserId: dan }), /not_self/);
			await refused(trust({ userId: dan, subjectUserId: jake, subjectIdentityKey: randomBytes(31) }), /key_length/);
			await refused(trust({ userId: dan, subjectUserId: jake, signature: randomBytes(65) }), /signature_length/);
		});

		it('is kept once per key, and a new key is a new row', async () => {
			const { dan, jake, jakeKey } = await family();
			await trust({ userId: dan, subjectUserId: jake, subjectIdentityKey: jakeKey });
			await refused(trust({ userId: dan, subjectUserId: jake, subjectIdentityKey: jakeKey }), /Unique constraint/);
			await trust({ userId: dan, subjectUserId: jake, subjectIdentityKey: randomBytes(32) });
		});

		it('outlives the workspace it was made for', async () => {
			const { dan, jake, w } = await family();
			const row = await trust({ userId: dan, subjectUserId: jake, viaWorkspaceId: w });
			await prisma.workspace.delete({ where: { id: w } });
			const kept = await prisma.e2eePersonTrust.findUnique({ where: { id: row.id } });
			assert.ok(kept);
			assert.equal(kept.viaWorkspaceId, null);
		});
	});

	describe('being let in', () => {
		it('needs the membership, in an encrypted workspace, by someone else', async () => {
			const { dan, jake, w } = await family();
			const stranger = await person('Stranger');
			await refused(admit(w, stranger, dan), /membership_fkey|Foreign key/);
			await refused(admit(w, jake, jake), /not_self/);
			const plain = await workspace(dan, { name: 'Recipes' });
			await join(plain, jake);
			await refused(admit(plain, jake, dan), /not encrypted/);
		});

		it('goes when they are taken out of the workspace, by the ordinary removal', async () => {
			const { dan, jake, w } = await family();
			await admit(w, jake, dan);
			await removeWorkspaceMember(prisma, { workspaceId: w, userId: jake, actorUserId: dan });
			assert.equal(await prisma.e2eeAdmission.findUnique({ where: { workspaceId_userId: { workspaceId: w, userId: jake } } }), null);
		});

		it('stays, saying nobody, when the person who let them in deletes their account', async () => {
			const { jake, w } = await family();
			const maria = await person('Maria');
			await join(w, maria, 'ADMIN');
			await holdsKey(w, maria, maria);
			await admit(w, jake, maria);
			await prisma.user.delete({ where: { id: maria } });
			const row = await prisma.e2eeAdmission.findUnique({ where: { workspaceId_userId: { workspaceId: w, userId: jake } } });
			assert.ok(row);
			assert.equal(row.admittedByUserId, null);
		});
	});

	describe('how an account was made', () => {
		it('takes only the four known answers', async () => {
			await refused(person('Odd', { createdVia: 'magic' }), /created_via_check/);
		});

		it("the backfill says 'invitation' only where a used registration invite proves it", async () => {
			const migration = fs.readFileSync(path.join(__dirname, '../prisma/migrations/20270101120000_e2ee_people/migration.sql'), 'utf8');
			const backfill = migration.match(/UPDATE "user" u SET "created_via" = 'invitation'[\s\S]*?\);/);
			assert.ok(backfill, 'the backfill statement is where this test expects it');
			const admin = await person('Admin');
			const invited = await person('Invited');
			const pending = await person('Pending');
			const nobody = await person('Nobody');
			const emailOf = async (id) => (await prisma.user.findUnique({ where: { id }, select: { email: true } })).email;
			const invite = async (email, usedAt) => prisma.userRegistrationInviteToken.create({
				data: { email: email.toUpperCase(), createdByUserId: admin, tokenHash: randomBytes(32).toString('hex'), expiresAt: new Date(Date.now() + DAY), usedAt },
			});
			await invite(await emailOf(invited), new Date());
			await invite(await emailOf(pending), null);
			await prisma.$executeRawUnsafe(backfill[0]);
			const via = async (id) => (await prisma.user.findUnique({ where: { id }, select: { createdVia: true } })).createdVia;
			assert.equal(await via(invited), 'invitation');
			assert.equal(await via(pending), null);
			assert.equal(await via(nobody), null);
		});

		function call(router, { method = 'POST', url: reqUrl, body, auth }) {
			return new Promise((resolve) => {
				const req = Readable.from([Buffer.from(JSON.stringify(body))]);
				Object.assign(req, { method, url: reqUrl, auth, socket: { remoteAddress: '203.0.115.9' }, headers: { host: 'notes.test', origin: 'http://notes.test' } });
				const out = {};
				const res = {
					headersSent: false,
					getHeader: (name) => out[name],
					setHeader: (name, value) => { out[name] = value; },
					writeHead(status) { this.statusCode = status; this.headersSent = true; },
					end(text) { resolve({ status: this.statusCode, body: text ? JSON.parse(text) : null }); },
				};
				router(req, res);
			});
		}

		async function madeVia(email) {
			const user = await prisma.user.findUnique({ where: { email }, select: { id: true, createdVia: true } });
			if (user) createdUsers.push(user.id);
			return user?.createdVia;
		}

		it("is 'sign-up' when sign-up is open, and 'invitation' when a registration invite was used", async () => {
			const { createApiAuthRouter } = require('../server/authRouter');
			const router = createApiAuthRouter({ prisma });
			const tag = randomUUID().slice(0, 8);

			const open = `open-${tag}@example.com`;
			const a = await call(router, { url: '/api/auth/register', body: { email: open, name: 'Open', password: 'tractor-lamp-42-river' } });
			assert.equal(a.status, 201, JSON.stringify(a.body));
			assert.equal(await madeVia(open), 'sign-up');

			const admin = await person('Admin');
			const invited = `invited-${tag}@example.com`;
			const token = randomBytes(24).toString('hex');
			await prisma.userRegistrationInviteToken.create({
				data: { email: invited, createdByUserId: admin, tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + DAY) },
			});
			const b = await call(router, { url: '/api/auth/register', body: { email: invited, name: 'Invited', password: 'tractor-lamp-42-river', inviteToken: token } });
			assert.equal(b.status, 201, JSON.stringify(b.body));
			assert.equal(await madeVia(invited), 'invitation');
		});

		it("is 'admin' when the server's admin makes it", async () => {
			const { createAdminRouter } = require('../server/adminRouter');
			const router = createAdminRouter({ prisma });
			const admin = await person('Admin', { role: 'ADMIN' });
			const email = `made-${randomUUID().slice(0, 8)}@example.com`;
			const answer = await call(router, { url: '/api/admin/users', auth: { userId: admin }, body: { email, name: 'Made', password: 'tractor-lamp-42-river', role: 'USER' } });
			assert.ok(answer.status >= 200 && answer.status < 300, JSON.stringify(answer.body));
			assert.equal(await madeVia(email), 'admin');
		});
	});

	describe('when someone joined a workspace', () => {
		it('is recorded from now on, by Prisma and by plain SQL alike', async () => {
			const dan = await person('Dan');
			const jake = await person('Jake');
			const w = await workspace(dan);
			const row = await join(w, jake);
			assert.ok(row.createdAt instanceof Date);
			const sam = await person('Sam');
			await prisma.$executeRawUnsafe('INSERT INTO "workspace_member" ("id", "user_id", "workspace_id", "role") VALUES ($1::uuid, $2::uuid, $3::uuid, \'VIEWER\')', randomUUID(), sam, w);
			const raw = await prisma.workspaceMember.findUnique({ where: { userId_workspaceId: { userId: sam, workspaceId: w } } });
			assert.ok(raw.createdAt instanceof Date);
		});
	});

	// ── who may ask, and about whom ─────────────────────────────────────────

	describe('the facts go only to someone who may check people in', () => {
		it('the owner holding the key gets them', async () => {
			const { dan, jake, w } = await family();
			assert.equal(await mayCheckPeopleIn(prisma, { userId: dan, workspaceId: w }), true);
			const facts = await checkFacts(prisma, { callerUserId: dan, workspaceId: w, subjectUserId: jake });
			assert.equal(facts.userId, jake);
			assert.equal(facts.name, 'Jake');
			assert.match(facts.email, /^jake-/);
			assert.ok(facts.accountMadeAt instanceof Date);
			assert.equal(facts.hasIdentity, true);
			assert.equal(facts.checkedBefore, false);
		});

		it('an admin holding the key does, an admin without it and an editor with it do not', async () => {
			const { jake, w } = await family();
			const maria = await person('Maria');
			await identity(maria);
			await join(w, maria, 'ADMIN');
			assert.equal(await checkFacts(prisma, { callerUserId: maria, workspaceId: w, subjectUserId: jake }), null, 'admin without the key');
			await holdsKey(w, maria, maria);
			assert.ok(await checkFacts(prisma, { callerUserId: maria, workspaceId: w, subjectUserId: jake }), 'admin with the key');
			await prisma.workspaceMember.update({ where: { userId_workspaceId: { userId: maria, workspaceId: w } }, data: { role: 'EDITOR' } });
			assert.equal(await checkFacts(prisma, { callerUserId: maria, workspaceId: w, subjectUserId: jake }), null, 'editor with the key');
		});

		it('nobody outside the workspace, nobody about themselves, nobody disabled', async () => {
			const { dan, jake, w } = await family();
			const stranger = await person('Stranger');
			assert.equal(await checkFacts(prisma, { callerUserId: stranger, workspaceId: w, subjectUserId: jake }), null);
			assert.equal(await checkFacts(prisma, { callerUserId: jake, workspaceId: w, subjectUserId: jake }), null);
			assert.equal(await checkFacts(prisma, { callerUserId: dan, workspaceId: w, subjectUserId: dan }), null);
			await prisma.user.update({ where: { id: dan }, data: { disabled: true } });
			assert.equal(await checkFacts(prisma, { callerUserId: dan, workspaceId: w, subjectUserId: jake }), null);
		});

		it('not in a workspace that is deleted, locked by Start over, or not encrypted', async () => {
			const locked = await family();
			const archive = await prisma.e2eeIdentityArchive.create({ data: { userId: locked.dan, identityPublicKey: randomBytes(32), identityWrapped: randomBytes(80), recoveryKit: randomBytes(80), recoveryGeneration: 0 } });
			await prisma.workspace.update({ where: { id: locked.w }, data: { e2eeLockedArchiveId: archive.id } });
			assert.equal(await checkFacts(prisma, { callerUserId: locked.dan, workspaceId: locked.w, subjectUserId: locked.jake }), null);
			assert.equal(await mayCheckPeopleIn(prisma, { userId: locked.dan, workspaceId: locked.w }), false);

			const gone = await family();
			await prisma.workspace.update({ where: { id: gone.w }, data: { deletedAt: new Date() } });
			assert.equal(await checkFacts(prisma, { callerUserId: gone.dan, workspaceId: gone.w, subjectUserId: gone.jake }), null);
			// Each side refuses by itself, not only because the other one does.
			assert.equal(await mayCheckPeopleIn(prisma, { userId: gone.dan, workspaceId: gone.w }), false);
			assert.equal(await awaitingCheck(prisma, { userId: gone.jake, workspaceId: gone.w }), null);

			const dan = await person('Dan');
			const jake = await person('Jake');
			const plain = await workspace(dan);
			await join(plain, jake);
			assert.equal(await checkFacts(prisma, { callerUserId: dan, workspaceId: plain, subjectUserId: jake }), null);
		});

		it('only about a member still waiting: not one let in, not the maker, not a stranger, not a disabled one', async () => {
			const { dan, jake, w } = await family();
			const stranger = await person('Stranger');
			assert.equal(await checkFacts(prisma, { callerUserId: dan, workspaceId: w, subjectUserId: stranger }), null);

			const maria = await person('Maria');
			await join(w, maria, 'ADMIN');
			await holdsKey(w, maria, maria);
			assert.equal(await awaitingCheck(prisma, { userId: dan, workspaceId: w }), null, 'the maker holds the key');
			assert.equal(await checkFacts(prisma, { callerUserId: maria, workspaceId: w, subjectUserId: dan }), null);

			const sam = await person('Sam');
			await join(w, sam);
			await admit(w, sam, dan);
			assert.equal(await checkFacts(prisma, { callerUserId: dan, workspaceId: w, subjectUserId: sam }), null, 'already let in');

			await prisma.user.update({ where: { id: jake }, data: { disabled: true } });
			assert.equal(await checkFacts(prisma, { callerUserId: dan, workspaceId: w, subjectUserId: jake }), null);
		});

		it('says how the account was made, or nothing rather than a guess', async () => {
			const { dan, jake, w } = await family();
			assert.equal((await checkFacts(prisma, { callerUserId: dan, workspaceId: w, subjectUserId: jake })).createdVia, null);
			await prisma.user.update({ where: { id: jake }, data: { createdVia: 'admin' } });
			assert.equal((await checkFacts(prisma, { callerUserId: dan, workspaceId: w, subjectUserId: jake })).createdVia, 'admin');
		});

		it('says whether they have set up encryption yet', async () => {
			const dan = await person('Dan');
			const newcomer = await person('Newcomer');
			await identity(dan);
			const w = await workspace(dan, { encrypted: true });
			await join(w, newcomer);
			const facts = await checkFacts(prisma, { callerUserId: dan, workspaceId: w, subjectUserId: newcomer });
			assert.equal(facts.hasIdentity, false);
			assert.equal(facts.checkedBefore, false);
		});
	});

	// ── "shared" ───────────────────────────────────────────────────────────────

	describe('what counts as having shared before', () => {
		const facts = ({ dan, jake, w }) => checkFacts(prisma, { callerUserId: dan, workspaceId: w, subjectUserId: jake });

		it('nothing at all is "never"', async () => {
			const world = await family();
			const answer = await facts(world);
			assert.equal(answer.shared, 'never');
			assert.equal(answer.sharedSince, null);
		});

		it('an ordinary workspace both were in before he joined counts, from when the second of them got there', async () => {
			const world = await family();
			const recipes = await workspace(world.dan, { name: 'Recipes' });
			await prisma.workspaceMember.update({ where: { userId_workspaceId: { userId: world.dan, workspaceId: recipes } }, data: { createdAt: daysAgo(400) } });
			await join(recipes, world.jake, 'VIEWER', daysAgo(300));
			const answer = await facts(world);
			assert.equal(answer.shared, 'since');
			assert.ok(Math.abs(answer.sharedSince.getTime() - daysAgo(300).getTime()) < 5000);
		});

		it('being added to one alongside the invitation does not: that is the invitation, not history', async () => {
			const world = await family();
			const recipes = await workspace(world.dan, { name: 'Recipes' });
			await join(recipes, world.jake, 'VIEWER', new Date(Date.now() + 1000));
			assert.equal((await facts(world)).shared, 'never');
		});

		it('"add me to Recipes too" does not either: history counts from the first invitation, not the join', async () => {
			const world = await family();
			const email = (await prisma.user.findUnique({ where: { id: world.jake }, select: { email: true } })).email;
			// Dan invited him to Family an hour ago; he accepted Recipes first, then Family just now.
			await prisma.inviteToken.create({
				data: { email: email.toUpperCase(), workspaceId: world.w, createdByUserId: world.dan, role: 'EDITOR', token: randomBytes(24).toString('hex'), expiresAt: new Date(Date.now() + DAY), used: true, createdAt: new Date(Date.now() - 3600000) },
			});
			const recipes = await workspace(world.dan, { name: 'Recipes' });
			await prisma.workspaceMember.update({ where: { userId_workspaceId: { userId: world.dan, workspaceId: recipes } }, data: { createdAt: daysAgo(400) } });
			await join(recipes, world.jake, 'VIEWER', new Date(Date.now() - 60000));
			assert.equal((await facts(world)).shared, 'never');
		});

		it('a membership from before dates were kept is "undated", never a made-up date', async () => {
			const world = await family();
			const recipes = await workspace(world.dan, { name: 'Recipes' });
			await join(recipes, world.jake, 'VIEWER', null);
			await sharedNote({ from: world.dan, to: world.jake, respondedAt: daysAgo(900) });
			const answer = await facts(world);
			assert.equal(answer.shared, 'undated');
			assert.equal(answer.sharedSince, null);
		});

		it('a deleted workspace does not count', async () => {
			const world = await family();
			const old = await workspace(world.dan, { name: 'Old' });
			await prisma.workspaceMember.update({ where: { userId_workspaceId: { userId: world.dan, workspaceId: old } }, data: { createdAt: daysAgo(100) } });
			await join(old, world.jake, 'VIEWER', daysAgo(50));
			await prisma.workspace.update({ where: { id: old }, data: { deletedAt: new Date() } });
			assert.equal((await facts(world)).shared, 'never');
		});

		it('another encrypted workspace counts only once both are in it properly', async () => {
			const world = await family();
			const christmas = await workspace(world.dan, { encrypted: true, name: 'Christmas' });
			await prisma.workspaceMember.update({ where: { userId_workspaceId: { userId: world.dan, workspaceId: christmas } }, data: { createdAt: daysAgo(100) } });
			await join(christmas, world.jake, 'EDITOR', daysAgo(10));
			assert.equal((await facts(world)).shared, 'never', 'waiting in two of your workspaces is not history');
			await admit(christmas, world.jake, world.dan);
			const answer = await facts(world);
			assert.equal(answer.shared, 'since');
			assert.ok(Math.abs(answer.sharedSince.getTime() - daysAgo(10).getTime()) < 5000);
		});

		it('a note shared either way counts once it was accepted, taken away since or not', async () => {
			const accepted = await family();
			await sharedNote({ from: accepted.jake, to: accepted.dan, respondedAt: daysAgo(60) });
			const a = await facts(accepted);
			assert.equal(a.shared, 'since');
			assert.ok(Math.abs(a.sharedSince.getTime() - daysAgo(60).getTime()) < 5000);

			const revoked = await family();
			await sharedNote({ from: revoked.dan, to: revoked.jake, status: 'REVOKED', respondedAt: daysAgo(20) });
			assert.equal((await facts(revoked)).shared, 'since');
		});

		it('a note never accepted does not: declined, still pending, or withdrawn unanswered', async () => {
			const world = await family();
			await sharedNote({ from: world.dan, to: world.jake, status: 'DECLINED', respondedAt: daysAgo(40) });
			await sharedNote({ from: world.jake, to: world.dan, status: 'PENDING', respondedAt: null });
			await sharedNote({ from: world.dan, to: world.jake, status: 'REVOKED', respondedAt: null });
			assert.equal((await facts(world)).shared, 'never');
		});

		it('a note accepted after he joined does not', async () => {
			const world = await family();
			await sharedNote({ from: world.jake, to: world.dan, respondedAt: new Date(Date.now() + 1000) });
			assert.equal((await facts(world)).shared, 'never');
		});

		it('the earliest of everything is the date', async () => {
			const world = await family();
			await sharedNote({ from: world.jake, to: world.dan, respondedAt: daysAgo(30) });
			const recipes = await workspace(world.dan, { name: 'Recipes' });
			await prisma.workspaceMember.update({ where: { userId_workspaceId: { userId: world.dan, workspaceId: recipes } }, data: { createdAt: daysAgo(400) } });
			await join(recipes, world.jake, 'VIEWER', daysAgo(200));
			const garden = await workspace(world.dan, { name: 'Garden' });
			await prisma.workspaceMember.update({ where: { userId_workspaceId: { userId: world.dan, workspaceId: garden } }, data: { createdAt: daysAgo(400) } });
			await join(garden, world.jake, 'VIEWER', daysAgo(100));
			const answer = await facts(world);
			assert.ok(Math.abs(answer.sharedSince.getTime() - daysAgo(200).getTime()) < 5000);
		});
	});

	describe('checked before', () => {
		it('is true for the key they have now, and false once they have a new one', async () => {
			const world = await family();
			await prisma.e2eePersonTrust.create({ data: { userId: world.dan, subjectUserId: world.jake, subjectIdentityKey: world.jakeKey, signature: randomBytes(66) } });
			assert.equal((await checkFacts(prisma, { callerUserId: world.dan, workspaceId: world.w, subjectUserId: world.jake })).checkedBefore, true);
			await identity(world.jake, randomBytes(32));
			assert.equal((await checkFacts(prisma, { callerUserId: world.dan, workspaceId: world.w, subjectUserId: world.jake })).checkedBefore, false);
		});

		it("someone else's check of him is not yours", async () => {
			const world = await family();
			const maria = await person('Maria');
			await prisma.e2eePersonTrust.create({ data: { userId: maria, subjectUserId: world.jake, subjectIdentityKey: world.jakeKey, signature: randomBytes(66) } });
			assert.equal((await checkFacts(prisma, { callerUserId: world.dan, workspaceId: world.w, subjectUserId: world.jake })).checkedBefore, false);
		});
	});
	// ── step 2: joining, and the doors that stay shut until someone is checked in ──

	function route(router, { method = 'POST', url: reqUrl, body, auth }) {
		return new Promise((resolve) => {
			const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
			Object.assign(req, { method, url: reqUrl, auth, socket: { remoteAddress: '203.0.115.9' }, headers: { host: 'notes.test', origin: 'http://notes.test' } });
			const res = {
				headersSent: false,
				setHeader() {},
				getHeader() {},
				writeHead(status) { this.statusCode = status; this.headersSent = true; },
				end(text) { resolve({ status: this.statusCode, body: text ? JSON.parse(text) : null }); },
			};
			router(req, res);
		});
	}

	describe('joining by invitation, through the real routes', () => {
		it('the owner invites, the person accepts, and they are in it waiting: no key, a role that does nothing yet', async () => {
			const { createInviteRouter } = require('../server/inviteRouter');
			const invites = createInviteRouter({ prisma });
			const dan = await person('Dan');
			const jake = await person('Jake');
			const w = await workspace(dan, { encrypted: true, name: 'Family' });
			const jakeEmail = (await prisma.user.findUnique({ where: { id: jake }, select: { email: true } })).email;

			const sent = await route(invites, { url: `/api/workspaces/${w}/invites`, auth: { userId: dan, workspaceId: w }, body: { identifier: jakeEmail, role: 'ADMIN', sendEmail: false } });
			assert.equal(sent.status, 201, JSON.stringify(sent.body));
			const invite = await prisma.inviteToken.findFirst({ where: { workspaceId: w }, select: { token: true } });
			const accepted = await route(invites, { url: '/api/invites/accept', auth: { userId: jake, workspaceId: w }, body: { token: invite.token } });
			assert.equal(accepted.status, 200, JSON.stringify(accepted.body));

			assert.ok(await awaitingCheck(prisma, { userId: jake, workspaceId: w }));
			assert.equal(await isCheckedIn(prisma, { userId: jake, workspaceId: w }), false);
			assert.equal(await isWaitingInEncrypted(prisma, { userId: jake, workspaceId: w }), true);
			assert.equal(await prisma.e2eeWorkspaceKey.count({ where: { workspaceId: w, userId: jake } }), 0);

			// Invited as an admin, but not checked in: can't invite anyone, or take Dan's people out.
			const sam = await person('Sam');
			await join(w, sam);
			const samEmail = (await prisma.user.findUnique({ where: { id: sam }, select: { email: true } })).email;
			assert.equal((await route(invites, { url: `/api/workspaces/${w}/invites`, auth: { userId: jake, workspaceId: w }, body: { identifier: 'someone@example.com', role: 'EDITOR', sendEmail: false } })).status, 403);
			assert.equal((await route(invites, { method: 'DELETE', url: `/api/workspaces/${w}/members/${sam}`, auth: { userId: jake, workspaceId: w }, body: {} })).status, 403);
			assert.ok(await prisma.workspaceMember.findUnique({ where: { userId_workspaceId: { userId: sam, workspaceId: w } } }), samEmail);

			// The check screen's facts count from the invitation, which is on record now.
			const facts = await checkFacts(prisma, { callerUserId: dan, workspaceId: w, subjectUserId: jake });
			assert.equal(facts.shared, 'never');
		});

		it("nobody without the key can invite: a waiting admin, or anyone while it's locked", async () => {
			const { createInviteRouter } = require('../server/inviteRouter');
			const invites = createInviteRouter({ prisma });
			const { dan, w } = await family();
			const archive = await prisma.e2eeIdentityArchive.create({ data: { userId: dan, identityPublicKey: randomBytes(32), identityWrapped: randomBytes(80), recoveryKit: randomBytes(80), recoveryGeneration: 0 } });
			await prisma.workspace.update({ where: { id: w }, data: { e2eeLockedArchiveId: archive.id } });
			const answer = await route(invites, { url: `/api/workspaces/${w}/invites`, auth: { userId: dan, workspaceId: w }, body: { identifier: 'someone@example.com', role: 'EDITOR', sendEmail: false } });
			assert.equal(answer.status, 409);
			assert.equal(answer.body.code, 'E2EE_CANT_INVITE');
			assert.equal(await prisma.inviteToken.count({ where: { workspaceId: w } }), 0);
		});

		it('renaming it is for someone checked in, whatever their role', async () => {
			const { createWorkspaceRouter } = require('../server/workspaceRouter');
			const workspaces = createWorkspaceRouter({ prisma });
			const { dan, w } = await family();
			const adam = await person('Adam');
			await join(w, adam, 'ADMIN');
			const refused = await route(workspaces, { method: 'PATCH', url: `/api/workspaces/${w}`, auth: { userId: adam, workspaceId: w }, body: { name: `Hijacked ${randomUUID().slice(0, 6)}` } });
			assert.equal(refused.status, 403);
			assert.equal(refused.body.code, 'E2EE_NOT_CHECKED_IN');
			const renamed = await route(workspaces, { method: 'PATCH', url: `/api/workspaces/${w}`, auth: { userId: dan, workspaceId: w }, body: { name: `Family ${randomUUID().slice(0, 6)}` } });
			assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
		});

		it("someone else replaying a create with Family's id gets no key, whatever they send", async () => {
			const { createWorkspaceRouter } = require('../server/workspaceRouter');
			const workspaces = createWorkspaceRouter({ prisma });
			const { jake, w } = await family();
			await prisma.e2eeDevice.create({ data: { userId: jake, keyId: 'b'.repeat(32), encodedPublicKeys: randomBytes(1218), signature: randomBytes(66) } });
			const answer = await route(workspaces, {
				url: '/api/workspaces',
				auth: { userId: jake, workspaceId: w },
				body: { id: w, name: `Mine ${randomUUID().slice(0, 6)}`, encrypted: true, e2ee: { deviceKeyId: 'b'.repeat(32), workspaceKey: { forDevice: randomBytes(1248).toString('base64url'), forRecovery: randomBytes(80).toString('base64url') } } },
			});
			assert.ok(answer.status >= 400, `refused (${answer.status})`);
			assert.equal(await prisma.e2eeWorkspaceKey.count({ where: { workspaceId: w, userId: jake } }), 0);
		});
	});

	describe('your own copy of the key', () => {
		it("the maker may; someone else only with an admission for the identity they have now", async () => {
			const { dan, jake, jakeKey, w } = await family();
			assert.equal(await mayHoldOwnKey(prisma, { userId: dan, workspaceId: w }), true);
			assert.equal(await mayHoldOwnKey(prisma, { userId: jake, workspaceId: w }), false);
			await admit(w, jake, dan, jakeKey);
			assert.equal(await mayHoldOwnKey(prisma, { userId: jake, workspaceId: w }), true);
			await identity(jake, randomBytes(32));
			assert.equal(await mayHoldOwnKey(prisma, { userId: jake, workspaceId: w }), false, 'an admission for an identity they replaced');

			const plain = await workspace(dan, { name: 'Recipes' });
			assert.equal(await mayHoldOwnKey(prisma, { userId: dan, workspaceId: plain }), false, 'an ordinary workspace has no key');
			assert.equal(await isWaitingInEncrypted(prisma, { userId: jake, workspaceId: plain }), false);
		});
	});

	describe('setting up with no workspace of your own', () => {
		async function setupFor(userId) {
			const identityKey = await identityKeys.generateIdentityKey();
			const device = await deviceKeys.generateDeviceKeys();
			const signature = await identityKeys.signDeviceKeys(identityKey, userId, device.encoded);
			const b64 = (bytes) => Buffer.from(bytes).toString('base64url');
			return {
				raw: { setup: { identityPublicKey: b64(identityKey.publicKey), identityWrapped: b64(randomBytes(80)), recoveryKit: b64(randomBytes(96)), devicePublicKeys: b64(device.encoded), deviceSignature: b64(signature), appDeviceId: 'phone' } },
				keyId: Buffer.from(device.keyId).toString('hex'),
			};
		}

		it('the same setup twice at once keeps one identity and one device', async () => {
			const jake = await person('Jake');
			const { raw, keyId } = await setupFor(jake);
			const results = await Promise.all([1, 2].map(() => setUpIdentity(prisma, { userId: jake, raw, mayCreateIdentity: async () => true })));
			assert.deepEqual(results.map((r) => r.deviceKeyId), [keyId, keyId]);
			assert.equal(await prisma.e2eeIdentity.count({ where: { userId: jake } }), 1);
			assert.equal(await prisma.e2eeDevice.count({ where: { userId: jake } }), 1);
		});

		it('keeps nothing without the pass, or when the device is not signed by the identity', async () => {
			const jake = await person('Jake');
			const { raw } = await setupFor(jake);
			await assert.rejects(setUpIdentity(prisma, { userId: jake, raw, mayCreateIdentity: async () => false }), (err) => err.code === 'E2EE_PASSWORD_NEEDED');
			const unsigned = { setup: { ...raw.setup, deviceSignature: randomBytes(66).toString('base64url') } };
			await assert.rejects(setUpIdentity(prisma, { userId: jake, raw: unsigned, mayCreateIdentity: async () => true }), (err) => err.code === 'E2EE_BAD_SIGNATURE');
			assert.equal(await prisma.e2eeIdentity.count({ where: { userId: jake } }), 0);
			assert.equal(await prisma.e2eeDevice.count({ where: { userId: jake } }), 0);
		});
	});
});
