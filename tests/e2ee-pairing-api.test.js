'use strict';

// The device's calls for checking two of your devices (src/core/e2ee/pairingApi.ts), against the
// real routes (server/e2eeRouter.js) on the stand-in database: the client's fetch goes straight into
// the router, so a path, method, header or body shape that doesn't match the server fails here.
// Also how failures come back: "couldn't reach the server" and "the server said no" are different
// things to tell a person, so they're different errors.
//
// Run individually:  node --test tests/e2ee-pairing-api.test.js

require('ts-node/register/transpile-only');

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Readable } = require('node:stream');
const { randomUUID } = require('node:crypto');
const { makeDb } = require('./helpers/e2eeDb');
const { createE2eeRouter } = require('../server/e2eeRouter');

const T0 = Date.UTC(2026, 11, 27, 3, 0, 0);
const b64 = (bytes) => Buffer.from(bytes).toString('base64url');
const bytesOf = (size, fill = 7) => b64(Buffer.alloc(size, fill));

// The world the bridge talks to; each test makes its own.
let world;
let serverDown = false;
let gatewayDown = false;

/** The router's answer to one request, as the router writes it. */
function route(handle, { method, url, body, userId, headers }) {
	return new Promise((resolve, reject) => {
		const req = Readable.from(body === undefined ? [] : [Buffer.from(body)]);
		Object.assign(req, { method, url, headers: { host: 'localhost', origin: 'http://localhost', ...headers }, auth: userId ? { userId } : null });
		const res = {
			headersSent: false,
			setHeader() {},
			writeHead(status) {
				this.statusCode = status;
				this.headersSent = true;
			},
			end(data) {
				resolve({ status: this.statusCode, body: data ? String(data) : null });
			},
		};
		if (!world.handle(req, res)) reject(new Error(`no route: ${method} ${url}`));
	});
}

// src/core/network.ts pulls in the debug logger, which only loads in a browser: stand its fetch
// helper in with one that hands the request to the router, as the signed-in person of the moment.
const networkPath = path.join(__dirname, '..', 'src', 'core', 'network.ts');
require.cache[networkPath] = {
	id: networkPath,
	filename: networkPath,
	loaded: true,
	exports: {
		fetchWithTimeout: async (input, init = {}) => {
			if (serverDown) throw new TypeError('Failed to fetch');
			if (gatewayDown) return new Response('bad gateway', { status: 502 });
			const headers = Object.fromEntries(Object.entries(init.headers || {}).map(([name, value]) => [name.toLowerCase(), value]));
			const answer = await route(world.handle, { method: init.method || 'GET', url: String(input), body: init.body, userId: world.signedIn, headers });
			return new Response(answer.body, { status: answer.status, headers: { 'content-type': 'application/json' } });
		},
	},
};

const api = require('../src/core/e2ee/pairingApi.ts');

async function personWithDevice(db, keyId = 'a'.repeat(32)) {
	const userId = randomUUID();
	await db.e2eeIdentity.create({ data: { userId, identityPublicKey: Buffer.alloc(32, 1), identityWrapped: Buffer.alloc(64, 2), recoveryKit: Buffer.alloc(64, 3) } });
	await db.e2eeDevice.create({ data: { userId, keyId, appDeviceId: 'phone', encodedPublicKeys: Buffer.alloc(1218), signature: Buffer.alloc(66) } });
	return { userId, keyId };
}

beforeEach(() => {
	serverDown = false;
	gatewayDown = false;
	const db = makeDb();
	world = { db, handle: createE2eeRouter({ prisma: db, now: () => T0 }), signedIn: null };
});

describe('the device side of the check', () => {
	it('asks, answers and carries messages both ways with the right token', async () => {
		const { userId, keyId } = await personWithDevice(world.db);
		world.signedIn = userId;

		const sessionId = randomUUID();
		const asked = await api.createPairing({ sessionId, appDeviceId: 'laptop', label: 'Chrome on Windows', commitment: bytesOf(32) });
		assert.equal(asked.session.sessionId, sessionId);
		assert.equal(typeof asked.token, 'string');

		const requests = await api.listPairingRequests();
		assert.deepEqual(requests.map((request) => [request.sessionId, request.label]), [[sessionId, 'Chrome on Windows']]);

		const answered = await api.acceptPairing(sessionId, keyId);
		assert.deepEqual(answered.messages.map((message) => [message.side, message.type]), [['joiner', 'commit']], 'the holder starts from the commitment');
		assert.notEqual(answered.token, asked.token);

		const sent = await api.postPairingMessage(sessionId, answered.token, 'key', bytesOf(32, 9));
		const seen = await api.readPairingMessages(sessionId, asked.token, answered.messages.at(-1).seq);
		assert.equal(seen.side, 'joiner');
		assert.deepEqual(seen.messages.map((message) => [message.seq, message.type, message.body]), [[sent.seq, 'key', bytesOf(32, 9)]]);

		await api.postPairingMessage(sessionId, asked.token, 'reveal', bytesOf(32 + 1184, 4));
		const holderSees = await api.readPairingMessages(sessionId, answered.token, sent.seq);
		assert.equal(holderSees.side, 'holder');
		assert.deepEqual(holderSees.messages.map((message) => message.type), ['reveal']);

		// Ended: the other side learns it from the status, and the messages are gone from the server.
		await api.abortPairing(sessionId, asked.token);
		const after = await api.readPairingMessages(sessionId, answered.token, 0);
		assert.equal(after.status, 'aborted');
		assert.deepEqual(after.messages, []);
	});

	it("says no in the server's words: a check someone already answered, a token that isn't it", async () => {
		const { userId, keyId } = await personWithDevice(world.db);
		world.signedIn = userId;
		const sessionId = randomUUID();
		const asked = await api.createPairing({ sessionId, appDeviceId: 'laptop', label: 'Laptop', commitment: bytesOf(32) });
		await api.acceptPairing(sessionId, keyId);
		await assert.rejects(api.acceptPairing(sessionId, keyId), (error) => error instanceof api.PairingRequestError && typeof error.code === 'string');
		await assert.rejects(api.readPairingMessages(sessionId, 'not-the-token', 0), (error) => error instanceof api.PairingRequestError && error.status === 403);
		await assert.rejects(api.postPairingMessage(sessionId, asked.token, 'confirm', bytesOf(32)), (error) => error instanceof api.PairingRequestError, 'out of order');
	});

	it("tells a server it couldn't reach apart from one that said no", async () => {
		serverDown = true;
		await assert.rejects(api.listPairingRequests(), (error) => error instanceof api.PairingUnreachableError);
		serverDown = false;
		gatewayDown = true;
		await assert.rejects(api.createPairing({ sessionId: randomUUID(), appDeviceId: 'x', label: 'x', commitment: bytesOf(32) }), (error) => error instanceof api.PairingUnreachableError);
		gatewayDown = false;
		// Signed out: an answer, not an outage.
		await assert.rejects(api.listPairingRequests(), (error) => error instanceof api.PairingRequestError && error.status === 401);
	});

	it("lets someone with no other device ask nobody", async () => {
		const userId = randomUUID();
		world.signedIn = userId;
		await assert.rejects(
			api.createPairing({ sessionId: randomUUID(), appDeviceId: 'laptop', label: 'Laptop', commitment: bytesOf(32) }),
			(error) => error instanceof api.PairingRequestError && error.status >= 400 && error.status < 500,
		);
	});
});

describe('what becoming a device asks of the server', () => {
	it('reads your own identity, and refuses a device it cannot check', async () => {
		const { userId } = await personWithDevice(world.db);
		world.signedIn = userId;
		const become = api.createBecomeDeviceApi();
		const me = await become.readOwnKeys();
		assert.equal(me.identity.identityPublicKey, b64(Buffer.alloc(32, 1)));
		assert.equal(me.identity.identityWrapped, b64(Buffer.alloc(64, 2)));
		await assert.rejects(
			become.registerDevice({ devicePublicKeys: bytesOf(1218), deviceSignature: bytesOf(66), appDeviceId: 'laptop' }),
			(error) => error instanceof api.PairingRequestError && error.status === 400,
			'a signature the identity never made',
		);
	});

	it('reads nothing for a workspace you are not in', async () => {
		const { userId, keyId } = await personWithDevice(world.db);
		world.signedIn = userId;
		await assert.rejects(api.createBecomeDeviceApi().readWorkspaceKeys(randomUUID(), keyId), (error) => error instanceof api.PairingRequestError);
	});
});
