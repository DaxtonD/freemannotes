'use strict';

// Checking two devices before the keys change hands (server/e2eePairing.js and the device routes in
// server/e2eeKeys.js; plan decisions 46-49). The broker's rules come first: who may take each side,
// the order, the sizes, ending and expiry. Then the whole thing with the app's real crypto: a
// laptop asks, the phone that made the workspace answers, both compute the same pictures, the phone
// hands over the recovery master key, and the laptop becomes a device of its own that opens the
// workspace key, which is the claim decision 46 makes.
//
// Run individually:  node --test tests/e2ee-pairing.test.js

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const pairing = require('../server/e2eePairing');
const serverKeys = require('../server/e2eeKeys');

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 11, 27, 3, 0, 0);
const b64 = (bytes) => Buffer.from(bytes).toString('base64url');
const bytesOf = (size, fill = 7) => b64(Buffer.alloc(size, fill));

const { makeDb } = require('./helpers/e2eeDb');
const { makeSigningIdentity } = require('./helpers/deviceRemovalSigner');

/**
 * A person with an identity and one live device, for the broker tests. The identity key is real,
 * so `signRemoval` can sign a device's removal the way a device does (decision 55).
 */
async function personWithDevice(db, { keyId = 'a'.repeat(32) } = {}) {
	const userId = randomUUID();
	const identity = await makeSigningIdentity();
	await db.e2eeIdentity.create({ data: { userId, identityPublicKey: identity.publicKey, identityWrapped: Buffer.alloc(64), recoveryKit: Buffer.alloc(64) } });
	await db.e2eeDevice.create({ data: { userId, keyId, appDeviceId: 'phone', encodedPublicKeys: Buffer.alloc(1218), signature: Buffer.alloc(66) } });
	return { userId, keyId, identity, signRemoval: (deviceKeyId = keyId) => identity.sign(userId, deviceKeyId) };
}

async function ask(db, userId, extra = {}) {
	return pairing.createPairing({ prisma: db, userId, sessionId: randomUUID(), appDeviceId: 'laptop', label: 'Chrome on Windows', commitment: bytesOf(32), now: T0, ...extra });
}

const send = (db, userId, sessionId, token, type, body, now = T0) => pairing.postPairingMessage({ prisma: db, userId, sessionId, token, type, body, now });
const code = (pattern) => (error) => error.code === pattern;

describe('the broker between two of your devices', () => {
	it('needs something to join: an identity and a device that has the keys', async () => {
		const db = makeDb();
		const nobody = randomUUID();
		await assert.rejects(ask(db, nobody), code('E2EE_NO_IDENTITY'));
		const { userId, keyId } = await personWithDevice(db);
		await db.e2eeDevice.update({ where: { userId_keyId: { userId, keyId } }, data: { revokedAt: new Date(T0) } });
		await assert.rejects(ask(db, userId), code('E2EE_NO_DEVICE'));
	});

	it('runs in the check\'s order, from the right side, at the right size, and refuses the rest', async () => {
		const db = makeDb();
		const { userId, keyId } = await personWithDevice(db);
		const asked = await ask(db, userId);
		const id = asked.session.sessionId;
		assert.deepEqual(asked.session, { sessionId: id, purpose: 'own-device', keyHolderUserId: userId, joinerUserId: userId });

		// Nobody answered yet: the joiner can't carry on alone.
		await assert.rejects(send(db, userId, id, asked.token, 'reveal', bytesOf(1216)), code('E2EE_PAIRING_OUT_OF_ORDER'));
		const answered = await pairing.acceptPairing({ prisma: db, userId, sessionId: id, deviceKeyId: keyId, now: T0 });
		assert.deepEqual(answered.messages.map((m) => `${m.side}:${m.type}`), ['joiner:commit']);
		const joiner = asked.token;
		const holder = answered.token;

		await assert.rejects(send(db, userId, id, joiner, 'key', bytesOf(32)), code('E2EE_PAIRING_OUT_OF_ORDER'), 'the joiner cannot send the holder\'s key');
		await assert.rejects(send(db, userId, id, holder, 'key', bytesOf(31)), /32 bytes/);
		await send(db, userId, id, holder, 'key', bytesOf(32));
		await assert.rejects(send(db, userId, id, holder, 'encapsulation', bytesOf(1088)), code('E2EE_PAIRING_OUT_OF_ORDER'));
		await send(db, userId, id, joiner, 'reveal', bytesOf(1216));
		await send(db, userId, id, holder, 'encapsulation', bytesOf(1088));
		// No hand-over before both people confirmed.
		await assert.rejects(send(db, userId, id, holder, 'handover', bytesOf(80)), code('E2EE_PAIRING_OUT_OF_ORDER'));
		await send(db, userId, id, holder, 'confirm', bytesOf(32));
		await assert.rejects(send(db, userId, id, holder, 'handover', bytesOf(80)), code('E2EE_PAIRING_OUT_OF_ORDER'));
		await assert.rejects(send(db, userId, id, holder, 'confirm', bytesOf(32)), code('E2EE_PAIRING_OUT_OF_ORDER'), 'one confirm per side');
		await send(db, userId, id, joiner, 'confirm', bytesOf(32));
		await assert.rejects(send(db, userId, id, holder, 'handover', bytesOf(5000)), /too long/);
		await send(db, userId, id, holder, 'handover', bytesOf(80));

		const read = await pairing.readPairingMessages({ prisma: db, userId, sessionId: id, token: joiner, after: 1, now: T0 });
		assert.equal(read.side, 'joiner');
		assert.deepEqual(read.messages.map((m) => `${m.side}:${m.type}`), ['holder:key', 'joiner:reveal', 'holder:encapsulation', 'holder:confirm', 'joiner:confirm', 'holder:handover']);

		const done = await send(db, userId, id, joiner, 'done');
		assert.equal(done.status, 'done');
		// Over: the messages are gone and nothing more goes in.
		assert.equal(db.e2eePairingMessage.rows.size, 0);
		const after = await pairing.readPairingMessages({ prisma: db, userId, sessionId: id, token: holder, after: 0, now: T0 });
		assert.deepEqual([after.status, after.messages], ['done', []]);
		await assert.rejects(send(db, userId, id, holder, 'handover', bytesOf(80)), code('E2EE_PAIRING_GONE'));
	});

	it('keeps each side to its token: a third device or another person gets nowhere', async () => {
		const db = makeDb();
		const { userId, keyId } = await personWithDevice(db);
		const asked = await ask(db, userId);
		const id = asked.session.sessionId;
		await pairing.acceptPairing({ prisma: db, userId, sessionId: id, deviceKeyId: keyId, now: T0 });
		for (const token of ['', 'x'.repeat(43), undefined]) {
			await assert.rejects(pairing.readPairingMessages({ prisma: db, userId, sessionId: id, token, now: T0 }), code('E2EE_PAIRING_FORBIDDEN'));
			await assert.rejects(send(db, userId, id, token, 'key', bytesOf(32)), code('E2EE_PAIRING_FORBIDDEN'));
		}
		// Someone else, even holding the right token, finds nothing: it reads as gone, not forbidden.
		const stranger = await personWithDevice(db, { keyId: 'b'.repeat(32) });
		await assert.rejects(pairing.readPairingMessages({ prisma: db, userId: stranger.userId, sessionId: id, token: asked.token, now: T0 }), code('E2EE_PAIRING_GONE'));
		await assert.rejects(pairing.acceptPairing({ prisma: db, userId: stranger.userId, sessionId: id, deviceKeyId: stranger.keyId, now: T0 }), code('E2EE_PAIRING_GONE'));
		await assert.rejects(pairing.endPairing({ prisma: db, userId: stranger.userId, sessionId: id, now: T0 }), code('E2EE_PAIRING_GONE'));
	});

	it('lets the first of your devices answer, and only one of yours that has not been removed', async () => {
		const db = makeDb();
		const { userId, keyId } = await personWithDevice(db);
		const tablet = 'c'.repeat(32);
		await db.e2eeDevice.create({ data: { userId, keyId: tablet, encodedPublicKeys: Buffer.alloc(1218), signature: Buffer.alloc(66) } });
		const removed = 'd'.repeat(32);
		await db.e2eeDevice.create({ data: { userId, keyId: removed, encodedPublicKeys: Buffer.alloc(1218), signature: Buffer.alloc(66), revokedAt: new Date(T0) } });
		const asked = await ask(db, userId);
		const id = asked.session.sessionId;
		await assert.rejects(pairing.acceptPairing({ prisma: db, userId, sessionId: id, deviceKeyId: removed, now: T0 }), code('E2EE_NOT_YOUR_DEVICE'));
		await assert.rejects(pairing.acceptPairing({ prisma: db, userId, sessionId: id, deviceKeyId: 'e'.repeat(32), now: T0 }), code('E2EE_NOT_YOUR_DEVICE'));
		await pairing.acceptPairing({ prisma: db, userId, sessionId: id, deviceKeyId: keyId, now: T0 });
		await assert.rejects(pairing.acceptPairing({ prisma: db, userId, sessionId: id, deviceKeyId: tablet, now: T0 }), code('E2EE_PAIRING_TAKEN'));
		// Answered requests leave the bell.
		assert.deepEqual(await pairing.listPairingRequests({ prisma: db, userId, now: T0 }), []);
	});

	it('shows unanswered requests in the bell, and lets another device say no without taking a side', async () => {
		const db = makeDb();
		const { userId, keyId } = await personWithDevice(db);
		const asked = await ask(db, userId, { label: 'Firefox\u0007 on\nLinux' });
		const id = asked.session.sessionId;
		const listed = await pairing.listPairingRequests({ prisma: db, userId, now: T0 });
		assert.equal(listed.length, 1);
		assert.equal(listed[0].sessionId, id);
		assert.equal(listed[0].label, 'Firefox onLinux', 'control characters are dropped');
		assert.equal(listed[0].appDeviceId, 'laptop');
		assert.equal(listed[0].expiresAt, new Date(T0 + pairing.SESSION_LIFETIME_MS).toISOString());

		assert.deepEqual(await pairing.endPairing({ prisma: db, userId, sessionId: id, now: T0 }), { status: 'aborted', abortReason: 'cancelled' });
		const seen = await pairing.readPairingMessages({ prisma: db, userId, sessionId: id, token: asked.token, now: T0 });
		assert.deepEqual([seen.status, seen.messages], ['aborted', []]);
		assert.equal(db.e2eePairingMessage.rows.size, 0);

		// Once someone is answering, saying no needs a side.
		const second = await ask(db, userId);
		const answered = await pairing.acceptPairing({ prisma: db, userId, sessionId: second.session.sessionId, deviceKeyId: keyId, now: T0 });
		await assert.rejects(pairing.endPairing({ prisma: db, userId, sessionId: second.session.sessionId, now: T0 }), code('E2EE_PAIRING_FORBIDDEN'));
		assert.deepEqual(await pairing.endPairing({ prisma: db, userId, sessionId: second.session.sessionId, token: answered.token, now: T0 }), { status: 'aborted', abortReason: 'cancelled' });
	});

	it('says why a check stopped, and a side can only give its own kind of reason', async () => {
		const db = makeDb();
		const { userId, keyId } = await personWithDevice(db);
		const reasonAfter = async (sessionId, token) => (await pairing.readPairingMessages({ prisma: db, userId, sessionId, token, now: T0 })).abortReason;

		// Not me: from a device that hasn't answered.
		const refused = await ask(db, userId);
		assert.equal((await pairing.endPairing({ prisma: db, userId, sessionId: refused.session.sessionId, reason: 'not-me', now: T0 })).abortReason, 'not-me');
		assert.equal(await reasonAfter(refused.session.sessionId, refused.token), 'not-me');

		// The asking side can't plant a Not me on itself.
		const own = await ask(db, userId);
		assert.equal((await pairing.endPairing({ prisma: db, userId, sessionId: own.session.sessionId, token: own.token, reason: 'not-me', now: T0 })).abortReason, 'cancelled');

		// A mismatch, from the side that answered.
		const checked = await ask(db, userId);
		const answered = await pairing.acceptPairing({ prisma: db, userId, sessionId: checked.session.sessionId, deviceKeyId: keyId, now: T0 });
		assert.equal((await pairing.endPairing({ prisma: db, userId, sessionId: checked.session.sessionId, token: answered.token, reason: 'mismatch', now: T0 })).abortReason, 'mismatch');
		assert.equal(await reasonAfter(checked.session.sessionId, checked.token), 'mismatch', 'the asking side reads it');

		// Anything else is a cancel.
		const other = await ask(db, userId);
		assert.equal((await pairing.endPairing({ prisma: db, userId, sessionId: other.session.sessionId, token: other.token, reason: 'because', now: T0 })).abortReason, 'cancelled');
	});

	it('expires after ten minutes, and the next request sweeps it away', async () => {
		const db = makeDb();
		const { userId, keyId } = await personWithDevice(db);
		const asked = await ask(db, userId);
		const id = asked.session.sessionId;
		const later = T0 + pairing.SESSION_LIFETIME_MS;
		assert.deepEqual(await pairing.listPairingRequests({ prisma: db, userId, now: later }), []);
		await assert.rejects(pairing.acceptPairing({ prisma: db, userId, sessionId: id, deviceKeyId: keyId, now: later }), code('E2EE_PAIRING_GONE'));
		await assert.rejects(pairing.readPairingMessages({ prisma: db, userId, sessionId: id, token: asked.token, now: later }), code('E2EE_PAIRING_GONE'));
		await ask(db, userId, { now: later + 1 });
		assert.equal(db.e2eePairingSession.rows.has(id), false);
		assert.equal([...db.e2eePairingMessage.rows.values()].some((m) => m.sessionId === id), false);
	});

	it('keeps at most three open requests: a fourth ends the oldest', async () => {
		const db = makeDb();
		const { userId } = await personWithDevice(db);
		const made = [];
		for (let index = 0; index < 4; index += 1) made.push(await ask(db, userId, { now: T0 + index }));
		const statuses = made.map((m) => db.e2eePairingSession.rows.get(m.session.sessionId).status);
		assert.deepEqual(statuses, ['aborted', 'waiting', 'waiting', 'waiting']);
	});

	it('refuses a session id that is taken or not a UUID', async () => {
		const db = makeDb();
		const { userId } = await personWithDevice(db);
		const asked = await ask(db, userId);
		await assert.rejects(ask(db, userId, { sessionId: asked.session.sessionId }), code('E2EE_PAIRING_EXISTS'));
		await assert.rejects(ask(db, userId, { sessionId: 'not-a-uuid' }), code('E2EE_INVALID'));
		await assert.rejects(ask(db, userId, { commitment: bytesOf(31) }), /32 bytes/);
	});

	it('takes both confirms even when they arrive at the same moment', async () => {
		const db = makeDb();
		const { userId, keyId } = await personWithDevice(db);
		const asked = await ask(db, userId);
		const id = asked.session.sessionId;
		const answered = await pairing.acceptPairing({ prisma: db, userId, sessionId: id, deviceKeyId: keyId, now: T0 });
		await send(db, userId, id, answered.token, 'key', bytesOf(32));
		await send(db, userId, id, asked.token, 'reveal', bytesOf(1216));
		await send(db, userId, id, answered.token, 'encapsulation', bytesOf(1088));
		const [one, two] = await Promise.all([send(db, userId, id, asked.token, 'confirm', bytesOf(32)), send(db, userId, id, answered.token, 'confirm', bytesOf(32))]);
		assert.deepEqual([one.seq, two.seq].sort(), [5, 6]);
	});
});

describe('your devices, server side', () => {
	it('removing a device deletes its key copies, ends a check it was answering, and keeps it removed', async () => {
		const db = makeDb();
		const { userId, keyId, signRemoval } = await personWithDevice(db);
		const workspaceId = randomUUID();
		await db.e2eeWorkspaceKey.create({ data: { workspaceId, userId, recipient: keyId, epoch: 0, wrapped: Buffer.alloc(64), senderUserId: userId } });
		await db.e2eeWorkspaceKey.create({ data: { workspaceId, userId, recipient: 'recovery', epoch: 0, wrapped: Buffer.alloc(64), senderUserId: userId } });
		const asked = await ask(db, userId);
		await pairing.acceptPairing({ prisma: db, userId, sessionId: asked.session.sessionId, deviceKeyId: keyId, now: T0 });

		const signature = await signRemoval();
		const result = await serverKeys.revokeOwnDevice(db, { userId, keyId, raw: { signature } });
		assert.equal(result.deviceKeyId, keyId);
		assert.deepEqual([...db.e2eeWorkspaceKey.rows.values()].map((row) => row.recipient), ['recovery']);
		assert.equal(db.e2eePairingSession.rows.get(asked.session.sessionId).status, 'aborted');
		await assert.rejects(serverKeys.revokeOwnDevice(db, { userId: randomUUID(), keyId, raw: { signature } }), code('E2EE_NOT_YOUR_DEVICE'));
		// The signature is kept and handed to every device, which checks it before acting on it.
		const me = await serverKeys.readOwnE2ee(db, { userId });
		assert.equal(me.devices[0].revocationSignature, signature);
	});

	it('refuses a removal nobody signed: a stolen session alone can remove nothing (decision 55)', async () => {
		const db = makeDb();
		const { userId, keyId, signRemoval } = await personWithDevice(db);
		const stranger = await makeSigningIdentity();
		const other = 'b'.repeat(32);
		await db.e2eeDevice.create({ data: { userId, keyId: other, appDeviceId: 'laptop', encodedPublicKeys: Buffer.alloc(1218), signature: Buffer.alloc(66) } });
		// No signature, junk, another identity's, and one made for a different device.
		await assert.rejects(serverKeys.revokeOwnDevice(db, { userId, keyId, raw: {} }), (error) => error.status === 400);
		await assert.rejects(serverKeys.revokeOwnDevice(db, { userId, keyId, raw: { signature: 'not-a-signature' } }), (error) => error.status === 400);
		await assert.rejects(serverKeys.revokeOwnDevice(db, { userId, keyId, raw: { signature: await stranger.sign(userId, keyId) } }), code('E2EE_BAD_SIGNATURE'));
		await assert.rejects(serverKeys.revokeOwnDevice(db, { userId, keyId, raw: { signature: await signRemoval(other) } }), code('E2EE_BAD_SIGNATURE'));
		const me = await serverKeys.readOwnE2ee(db, { userId });
		assert.ok(me.devices.every((device) => device.revokedAt === null), 'nothing was removed');
	});

	// Ed25519 signatures are deterministic and the identity never changes (decision 34), so every valid
	// signature over one removal is the same bytes: "first" and "latest" can't differ, only stay put.
	it('removing a device already removed changes nothing', async () => {
		const db = makeDb();
		const { userId, keyId, signRemoval } = await personWithDevice(db);
		const first = await signRemoval();
		const firstResult = await serverKeys.revokeOwnDevice(db, { userId, keyId, raw: { signature: first } });
		const again = await serverKeys.revokeOwnDevice(db, { userId, keyId, raw: { signature: await signRemoval() } });
		assert.equal(again.revokedAt, firstResult.revokedAt);
		const me = await serverKeys.readOwnE2ee(db, { userId });
		assert.equal(me.devices[0].revocationSignature, first);
	});

	it('takes a copy of a workspace key only for your own live device, at an epoch you have, never over one', async () => {
		const db = makeDb();
		const { userId, keyId } = await personWithDevice(db);
		const workspaceId = randomUUID();
		await db.workspace.create({ data: { id: workspaceId, ownerUserId: userId } });
		const raw = { deviceKeyId: keyId, epoch: 0, wrapped: bytesOf(120) };
		await assert.rejects(serverKeys.addOwnDeviceWrap(db, { userId, workspaceId, raw }), code('E2EE_NO_KEY'));
		await db.e2eeWorkspaceKey.create({ data: { workspaceId, userId, recipient: 'recovery', epoch: 0, wrapped: Buffer.alloc(64), senderUserId: userId } });
		assert.deepEqual(await serverKeys.addOwnDeviceWrap(db, { userId, workspaceId, raw }), { created: true });
		assert.deepEqual(await serverKeys.addOwnDeviceWrap(db, { userId, workspaceId, raw: { ...raw, wrapped: bytesOf(120, 9) } }), { created: false });
		assert.equal(Buffer.from(db.e2eeWorkspaceKey.rows.get(`${workspaceId}|${userId}|${keyId}|0`).wrapped)[0], 7, 'the first copy stays');
		await assert.rejects(serverKeys.addOwnDeviceWrap(db, { userId, workspaceId, raw: { ...raw, deviceKeyId: 'f'.repeat(32) } }), code('E2EE_NOT_YOUR_DEVICE'));
		await assert.rejects(serverKeys.addOwnDeviceWrap(db, { userId, workspaceId, raw: { ...raw, epoch: -1 } }), /whole number/);
	});

	// Plan decision 66: someone else's workspace takes their copy only once they've been checked in, and
	// only for the identity they have now. Holding a recovery row isn't taken as proof on its own.
	it("in someone else's workspace, takes a copy only with an admission for the identity you have now", async () => {
		const db = makeDb();
		const { userId, keyId, identity } = await personWithDevice(db);
		const workspaceId = randomUUID();
		await db.workspace.create({ data: { id: workspaceId, ownerUserId: randomUUID() } });
		await db.e2eeWorkspaceKey.create({ data: { workspaceId, userId, recipient: 'recovery', epoch: 0, wrapped: Buffer.alloc(64), senderUserId: userId } });
		const raw = { deviceKeyId: keyId, epoch: 0, wrapped: bytesOf(120) };
		await assert.rejects(serverKeys.addOwnDeviceWrap(db, { userId, workspaceId, raw }), code('E2EE_NOT_CHECKED_IN'));

		await db.e2eeAdmission.create({ data: { workspaceId, userId, identityKey: Buffer.alloc(32, 1), admittedByUserId: randomUUID(), signature: Buffer.alloc(66) } });
		await assert.rejects(serverKeys.addOwnDeviceWrap(db, { userId, workspaceId, raw }), code('E2EE_NOT_CHECKED_IN'), 'an admission for another identity');

		db.e2eeAdmission.rows.get(`${workspaceId}|${userId}`).identityKey = Buffer.from(identity.publicKey);
		assert.deepEqual(await serverKeys.addOwnDeviceWrap(db, { userId, workspaceId, raw }), { created: true });
	});
});

// ── The routes ──────────────────────────────────────────────────────────────

const { Readable } = require('node:stream');
const { createE2eeRouter } = require('../server/e2eeRouter');

function request(handle, { method = 'GET', url, body, userId, origin = 'http://localhost', headers = {} }) {
	return new Promise((resolve, reject) => {
		const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
		Object.assign(req, { method, url, headers: { host: 'localhost', origin, ...headers }, auth: userId ? { userId } : null });
		const sent = {};
		const res = {
			headersSent: false,
			setHeader(name, value) {
				sent[name.toLowerCase()] = value;
			},
			writeHead(status, extra = {}) {
				this.statusCode = status;
				this.headersSent = true;
				for (const [name, value] of Object.entries(extra)) sent[name.toLowerCase()] = value;
			},
			end(data) {
				resolve({ status: this.statusCode, headers: sent, body: data ? JSON.parse(String(data)) : null });
			},
		};
		if (!handle(req, res)) reject(new Error(`not ours: ${method} ${url}`));
	});
}

function routerWorld() {
	const db = makeDb();
	const woken = [];
	const pushed = [];
	const ended = [];
	const handle = createE2eeRouter({
		prisma: db,
		onPairingChanged: (userId) => woken.push(userId),
		onPairingRequested: (request) => pushed.push(request),
		onPairingEnded: (ending) => ended.push(ending),
		now: () => T0,
	});
	return { db, woken, pushed, ended, handle };
}

describe('the check, through its routes', () => {
	it('answers only signed-in people, from this site', async () => {
		const { handle } = routerWorld();
		assert.equal((await request(handle, { url: '/api/e2ee/pairing' })).status, 401);
		const fromElsewhere = await request(handle, { method: 'POST', url: '/api/e2ee/pairing', body: {}, userId: randomUUID(), origin: 'https://evil.example' });
		assert.equal(fromElsewhere.status, 403);
	});

	it('asks, wakes and pushes the other devices, answers, and carries messages with the token in a header', async () => {
		const { db, woken, pushed, handle } = routerWorld();
		const { userId, keyId } = await personWithDevice(db);
		const sessionId = randomUUID();
		const asked = await request(handle, {
			method: 'POST',
			url: '/api/e2ee/pairing',
			body: { sessionId, commitment: bytesOf(32), appDeviceId: 'laptop', label: 'Chrome on Windows' },
			userId,
		});
		assert.equal(asked.status, 201);
		assert.equal(asked.headers['cache-control'], 'no-store');
		assert.deepEqual(woken, [userId]);
		assert.deepEqual(pushed, [{ userId, appDeviceId: 'laptop', label: 'Chrome on Windows' }]);

		const listed = await request(handle, { url: '/api/e2ee/pairing', userId });
		assert.deepEqual(listed.body.requests.map((r) => r.sessionId), [sessionId]);

		const answered = await request(handle, { method: 'POST', url: `/api/e2ee/pairing/${sessionId}/accept`, body: { deviceKeyId: keyId }, userId });
		assert.equal(answered.status, 200);
		const key = await request(handle, { method: 'POST', url: `/api/e2ee/pairing/${sessionId}/messages`, body: { token: answered.body.token, type: 'key', body: bytesOf(32) }, userId });
		assert.equal(key.status, 201);

		const noToken = await request(handle, { url: `/api/e2ee/pairing/${sessionId}/messages?after=1`, userId });
		assert.equal(noToken.status, 403);
		const read = await request(handle, { url: `/api/e2ee/pairing/${sessionId}/messages?after=1`, userId, headers: { 'x-pairing-token': asked.body.token } });
		assert.deepEqual(read.body.messages.map((m) => m.type), ['key']);

		const ended = await request(handle, { method: 'POST', url: `/api/e2ee/pairing/${sessionId}/abort`, body: { token: asked.body.token }, userId });
		assert.deepEqual(ended.body, { status: 'aborted', abortReason: 'cancelled' });
	});

	it('lets ten requests an hour through, and a refused one does not count', async () => {
		const { db, handle } = routerWorld();
		const { userId } = await personWithDevice(db);
		const refused = await request(handle, { method: 'POST', url: '/api/e2ee/pairing', body: { sessionId: 'nope', commitment: bytesOf(32) }, userId });
		assert.equal(refused.status, 400);
		for (let index = 0; index < 10; index += 1) {
			const made = await request(handle, { method: 'POST', url: '/api/e2ee/pairing', body: { sessionId: randomUUID(), commitment: bytesOf(32) }, userId });
			assert.equal(made.status, 201, `request ${index + 1}`);
		}
		const eleventh = await request(handle, { method: 'POST', url: '/api/e2ee/pairing', body: { sessionId: randomUUID(), commitment: bytesOf(32) }, userId });
		assert.equal(eleventh.status, 429);
		assert.ok(Number(eleventh.headers['retry-after']) > 0);
	});

	it('refuses bodies that are not JSON objects, and anything oversized', async () => {
		const { db, handle } = routerWorld();
		const { userId } = await personWithDevice(db);
		for (const body of [[1, 2], 'text', null]) {
			assert.equal((await request(handle, { method: 'POST', url: '/api/e2ee/pairing', body, userId })).status, 400);
		}
		const huge = await request(handle, { method: 'POST', url: '/api/e2ee/devices', body: { devicePublicKeys: 'A'.repeat(10_000) }, userId });
		assert.equal(huge.status, 400);
	});

	it('tells the inbox when a device was set up, and when someone said Not me', async () => {
		const { db, ended, handle } = routerWorld();
		const { userId, keyId } = await personWithDevice(db);
		const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

		const refused = await request(handle, { method: 'POST', url: '/api/e2ee/pairing', body: { sessionId: randomUUID(), appDeviceId: 'laptop', label: 'Windows · Chrome', commitment: bytesOf(32) }, userId });
		await request(handle, { method: 'POST', url: `/api/e2ee/pairing/${refused.body.session.sessionId}/abort`, body: { reason: 'not-me' }, userId });
		await settle();
		assert.deepEqual(ended, [{ userId, sessionId: refused.body.session.sessionId, label: 'Windows · Chrome', outcome: 'not-me' }]);

		// A plain cancel is not news.
		const cancelled = await request(handle, { method: 'POST', url: '/api/e2ee/pairing', body: { sessionId: randomUUID(), appDeviceId: 'laptop', label: 'Windows · Chrome', commitment: bytesOf(32) }, userId });
		await request(handle, { method: 'POST', url: `/api/e2ee/pairing/${cancelled.body.session.sessionId}/abort`, body: { token: cancelled.body.token }, userId });
		await settle();
		assert.equal(ended.length, 1);

		// A whole check, as far as the server can see one: the right messages in the right order.
		const asked = await request(handle, { method: 'POST', url: '/api/e2ee/pairing', body: { sessionId: randomUUID(), appDeviceId: 'laptop', label: 'Windows · Chrome', commitment: bytesOf(32) }, userId });
		const sessionId = asked.body.session.sessionId;
		const answered = await request(handle, { method: 'POST', url: `/api/e2ee/pairing/${sessionId}/accept`, body: { deviceKeyId: keyId }, userId });
		const post = (token, type, size) => request(handle, { method: 'POST', url: `/api/e2ee/pairing/${sessionId}/messages`, body: { token, type, body: size ? bytesOf(size) : '' }, userId });
		await post(answered.body.token, 'key', 32);
		await post(asked.body.token, 'reveal', 32 + 1184);
		await post(answered.body.token, 'encapsulation', 1088);
		await post(answered.body.token, 'confirm', 32);
		await post(asked.body.token, 'confirm', 32);
		await post(answered.body.token, 'handover', 64);
		const done = await post(asked.body.token, 'done', 0);
		assert.equal(done.body.status, 'done');
		await settle();
		assert.deepEqual(ended[1], { userId, sessionId, label: 'Windows · Chrome', outcome: 'set-up' });
	});

	it('removes a device through its route, and wakes the other devices', async () => {
		const { db, woken, handle } = routerWorld();
		const { userId, keyId, signRemoval } = await personWithDevice(db);
		// Unsigned through the route: refused, nothing woken.
		const unsigned = await request(handle, { method: 'POST', url: `/api/e2ee/devices/${keyId}/revoke`, userId, body: {} });
		assert.equal(unsigned.status, 400);
		assert.deepEqual(woken, []);
		const removed = await request(handle, { method: 'POST', url: `/api/e2ee/devices/${keyId}/revoke`, userId, body: { signature: await signRemoval() } });
		assert.equal(removed.status, 200);
		assert.equal(removed.body.deviceKeyId, keyId);
		assert.deepEqual(woken, [userId]);
		const notHex = await request(handle, { method: 'POST', url: '/api/e2ee/devices/not-a-key/revoke', userId, body: { signature: await signRemoval() } });
		assert.equal(notHex.status, 400);
	});
});

// ── The whole check, with the app's real crypto ─────────────────────────────

const { createMemoryKeyStore } = require('../src/core/e2ee/keyStore.ts');
const keys = require('../src/core/e2ee/workspaceKeys.ts');
const { fromBase64Url } = require('../src/core/e2ee/base64url.ts');
const { JoinerCeremony, KeyHolderCeremony } = require('../src/core/crypto/ceremony.ts');
const { unwrapSecret, sealKeyForDevice, openSealedKey } = require('../src/core/crypto/contentKeys.ts');
const { importIdentityKey, signDeviceKeys } = require('../src/core/crypto/identityKeys.ts');
const { generateDeviceKeys } = require('../src/core/crypto/deviceKeys.ts');
const { concatBytes, equalBytes, toHex } = require('../src/core/crypto/bytes.ts');

const ENCODED = (value) => fromBase64Url(value);

describe('the whole check, with the real crypto', () => {
	it('gets the laptop the workspace key the phone made, and nothing moves before both confirm', async () => {
		const db = makeDb();
		const userId = randomUUID();
		const workspaceId = randomUUID();
		await db.workspace.create({ data: { id: workspaceId, ownerUserId: userId } });

		// The phone made the encrypted workspace (phase 3): the server keeps what it always keeps.
		const phoneStore = createMemoryKeyStore();
		const payload = await keys.prepareEncryptedWorkspace({
			store: phoneStore,
			userId,
			workspaceId,
			appDeviceId: 'phone',
			phraseWords: ['anchor', 'velvet', 'orbit', 'harvest', 'pigeon', 'timber'],
		});
		const parsed = serverKeys.parseCreatePayload(JSON.parse(JSON.stringify(payload)));
		const { deviceKeyId: phoneKeyId } = await serverKeys.writeWorkspaceKeys(db, { mayCreateIdentity: async () => true, userId, workspaceId, payload: parsed });
		await keys.confirmSetup(phoneStore, userId);
		const phonePerson = await phoneStore.getPerson(userId);
		const phoneWorkspaceKey = await keys.openWorkspaceKey(phoneStore, userId, workspaceId);

		// The laptop asks. It picks the id first, because its commitment binds it.
		const sessionId = randomUUID();
		const session = { sessionId, purpose: 'own-device', keyHolderUserId: userId, joinerUserId: userId };
		const joining = await JoinerCeremony.start(session);
		const laptop = joining.ceremony;
		const asked = await pairing.createPairing({ prisma: db, userId, sessionId, appDeviceId: 'laptop', label: 'Chrome on Windows', commitment: b64(joining.message.commitment), now: T0 });
		assert.deepEqual(asked.session, session);

		// The phone sees it in the bell and answers.
		const [request] = await pairing.listPairingRequests({ prisma: db, userId, now: T0 });
		const answered = await pairing.acceptPairing({ prisma: db, userId, sessionId: request.sessionId, deviceKeyId: phoneKeyId, now: T0 });
		const commit = answered.messages.find((m) => m.type === 'commit');
		const holding = await KeyHolderCeremony.start(answered.session, { commitment: ENCODED(commit.body) });
		const phone = holding.ceremony;
		await send(db, userId, sessionId, answered.token, 'key', b64(holding.message.x25519));

		const read = async (token, after, type) => {
			const result = await pairing.readPairingMessages({ prisma: db, userId, sessionId, token, after, now: T0 });
			return result.messages.find((m) => m.type === type);
		};

		const keyMessage = await read(asked.token, 1, 'key');
		const reveal = await laptop.receiveKey({ x25519: ENCODED(keyMessage.body) });
		await send(db, userId, sessionId, asked.token, 'reveal', b64(concatBytes(reveal.x25519, reveal.mlkem)));

		const revealed = ENCODED((await read(answered.token, 2, 'reveal')).body);
		const fromPhone = await phone.receiveReveal({ x25519: revealed.slice(0, 32), mlkem: revealed.slice(32) });
		await send(db, userId, sessionId, answered.token, 'encapsulation', b64(fromPhone.message.mlkemCiphertext));

		const encapsulation = await read(asked.token, 3, 'encapsulation');
		const onLaptop = await laptop.receiveEncapsulation({ mlkemCiphertext: ENCODED(encapsulation.body) });
		// The seven pictures both people compare.
		assert.equal(fromPhone.pictures.length, 7);
		assert.deepEqual(onLaptop.pictures, fromPhone.pictures);

		// Both people confirm (the phone's after the seven forced choices, the laptop's after its
		// person says the phone's screen matched), and each device checks the other's MAC. The
		// broker refuses the hand-over before both confirms are in (tested above); ceremony.ts
		// refuses to seal before then (tests/crypto-ceremony.test.js).
		const phoneConfirm = await phone.confirm();
		const laptopConfirm = await laptop.confirm();
		await send(db, userId, sessionId, answered.token, 'confirm', b64(phoneConfirm.mac));
		await send(db, userId, sessionId, asked.token, 'confirm', b64(laptopConfirm.mac));
		const confirmFrom = async (token, side) => {
			const all = await pairing.readPairingMessages({ prisma: db, userId, sessionId, token, after: 0, now: T0 });
			return ENCODED(all.messages.find((m) => m.type === 'confirm' && m.side === side).body);
		};
		await phone.receiveConfirmation({ mac: await confirmFrom(answered.token, 'joiner') });
		await laptop.receiveConfirmation({ mac: await confirmFrom(asked.token, 'holder') });

		// Decision 46: the hand-over is the recovery master key and the identity public key.
		const sealed = await phone.seal('handover', concatBytes(phonePerson.recoveryMasterKey, phonePerson.identityPublicKey));
		await send(db, userId, sessionId, answered.token, 'handover', b64(sealed));
		const handover = await laptop.open('handover', ENCODED((await read(asked.token, 0, 'handover')).body));
		const recoveryMasterKey = handover.slice(0, 32);
		const identityPublicKey = handover.slice(32);

		// The laptop becomes a device: the identity key from what the server keeps, checked against
		// the public key the phone sent; its own keys signed and registered.
		const me = await serverKeys.readOwnE2ee(db, userId);
		const pkcs8 = await unwrapSecret(recoveryMasterKey, fromBase64Url(me.identity.identityWrapped), { purpose: 'identity-key', scopeId: userId, epoch: 0 });
		const identity = await importIdentityKey(pkcs8, identityPublicKey, true);
		const device = await generateDeviceKeys();
		const signature = await signDeviceKeys(identity, userId, device.encoded);
		const registered = await serverKeys.registerOwnDevice(db, { userId, raw: { devicePublicKeys: b64(device.encoded), deviceSignature: b64(signature), appDeviceId: 'laptop' } });
		assert.deepEqual(registered, { deviceKeyId: toHex(device.keyId), created: true });

		// Then the workspace key, from the recovery copy, sealed to itself.
		const rows = await serverKeys.readOwnWorkspaceKeys(db, { userId, workspaceId, deviceKeyId: registered.deviceKeyId });
		const recoveryRow = rows.find((row) => row.recipient === 'recovery');
		const descriptor = { purpose: 'workspace-key', scopeId: workspaceId, epoch: 0 };
		const workspaceKey = await unwrapSecret(recoveryMasterKey, fromBase64Url(recoveryRow.wrapped), descriptor);
		assert.ok(equalBytes(workspaceKey, phoneWorkspaceKey), 'the same key the phone holds');
		const forLaptop = await sealKeyForDevice({
			secret: workspaceKey,
			descriptor,
			recipient: { userId, identityPublicKey, encodedDeviceKeys: device.encoded, deviceSignature: signature },
			sender: identity,
		});
		assert.deepEqual(await serverKeys.addOwnDeviceWrap(db, { userId, workspaceId, raw: { deviceKeyId: registered.deviceKeyId, wrapped: b64(forLaptop) } }), { created: true });

		// Next time the laptop opens the workspace, its own copy opens.
		const again = await serverKeys.readOwnWorkspaceKeys(db, { userId, workspaceId, deviceKeyId: registered.deviceKeyId });
		const own = again.find((row) => row.recipient === registered.deviceKeyId);
		const opened = await openSealedKey({ sealed: fromBase64Url(own.wrapped), descriptor, recipient: device, senderIdentity: identityPublicKey });
		assert.ok(equalBytes(opened, phoneWorkspaceKey));

		assert.equal((await send(db, userId, sessionId, asked.token, 'done')).status, 'done');
		assert.equal(db.e2eePairingMessage.rows.size, 0);
	});

	it('a server that swaps a key in the middle gets different pictures on the two devices', async () => {
		const userId = randomUUID();
		const session = { sessionId: randomUUID(), purpose: 'own-device', keyHolderUserId: userId, joinerUserId: userId };
		const joining = await JoinerCeremony.start(session);
		const holding = await KeyHolderCeremony.start(session, joining.message);
		// The server hands the laptop its own key instead of the phone's.
		const impostor = await KeyHolderCeremony.start(session, joining.message);
		const reveal = await joining.ceremony.receiveKey(impostor.message);
		const fromPhone = await holding.ceremony.receiveReveal(reveal);
		const onLaptop = await joining.ceremony.receiveEncapsulation(fromPhone.message).catch(() => null);
		// Either the laptop can't even finish, or its pictures don't match the phone's.
		if (onLaptop) assert.notDeepEqual(onLaptop.pictures, fromPhone.pictures);
	});
});
