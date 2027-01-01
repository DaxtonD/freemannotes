'use strict';

// Who may open a live connection (server/socketUpgrade.js): refused before ws reads a frame unless
// the cookie is ours and good for that door. A real HTTP server, the real upgrade handler, the real
// cookie check, and a real ws client; only what's behind each door is a stand-in.
//
// Run individually:  node --test tests/socket-upgrade.test.js

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const WebSocket = require('ws');
const { setSigningSecret, signSession, getSessionFromRequest, COOKIE_NAME } = require('../server/auth');
const { isOwnOrigin } = require('../server/socketOrigin');
const { createUpgradeHandler, doorFor, mayEnter, REFUSAL_LOG_EVERY_MS } = require('../server/socketUpgrade');

const SECRET = 'socket-upgrade-test-secret-long-enough-0123456789';

/** A door that upgrades whoever reaches it and counts them. */
function openDoor() {
	const wss = new WebSocket.Server({ noServer: true });
	const door = {
		reached: 0,
		route: (req, socket, head) => {
			door.reached += 1;
			wss.handleUpgrade(req, socket, head, (conn) => conn.send('hello'));
		},
		close: () => wss.close(),
	};
	return door;
}

async function startServer({ routes, log = () => {}, now } = {}) {
	const doors = { metadata: openDoor(), yjs: openDoor(), e2ee: openDoor() };
	const server = http.createServer((req, res) => res.end());
	const logged = [];
	server.on('upgrade', createUpgradeHandler({
		getSession: getSessionFromRequest,
		isOwnOrigin: (req) => isOwnOrigin(req, ''),
		routes: routes ?? { metadata: doors.metadata.route, yjs: doors.yjs.route, e2ee: doors.e2ee.route },
		log: (...args) => {
			logged.push(args);
			log(...args);
		},
		now,
	}));
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	return {
		doors,
		logged,
		port: server.address().port,
		stop: async () => {
			for (const door of Object.values(doors)) door.close();
			await new Promise((resolve) => server.close(resolve));
		},
	};
}

/** What a connection attempt came to: 'open', or the HTTP status it was refused with, or 'dropped'. */
function attempt(port, urlPath, { cookie, origin } = {}) {
	return new Promise((resolve) => {
		const headers = {};
		if (cookie) headers.cookie = `${COOKIE_NAME}=${cookie}`;
		if (origin) headers.origin = origin;
		const client = new WebSocket(`ws://127.0.0.1:${port}${urlPath}`, { headers });
		let settled = false;
		const done = (value) => {
			if (settled) return;
			settled = true;
			resolve(value);
		};
		client.on('open', () => {
			client.close();
			done('open');
		});
		client.on('unexpected-response', (req, res) => {
			done(res.statusCode);
			req.destroy();
		});
		client.on('error', () => done('dropped'));
		client.on('close', () => done('dropped'));
	});
}

const ROOM_PATHS = {
	metadata: '/ws/metadata',
	yjs: '/yjs/ws-1:note-1',
	e2ee: '/e2ee/ws-1:note-1',
};

describe('who may open a socket', () => {
	let world;
	before(async () => {
		setSigningSecret(SECRET);
		world = await startServer();
	});
	after(async () => {
		await world.stop();
		setSigningSecret(process.env.AUTH_JWT_SECRET || '');
	});

	const good = () => signSession({ userId: 'user-1', role: 'USER', workspaceId: 'ws-1' });

	for (const [doorName, urlPath] of Object.entries(ROOM_PATHS)) {
		it(`${doorName}: no cookie is refused with a 401 and never reaches the door`, async () => {
			const before = world.doors[doorName].reached;
			assert.equal(await attempt(world.port, urlPath), 401);
			assert.equal(world.doors[doorName].reached, before);
		});

		it(`${doorName}: a cookie signed with another secret is refused`, async () => {
			const forged = jwt.sign({ userId: 'user-1', role: 'ADMIN', workspaceId: 'ws-1' }, 'somebody-elses-secret-0123456789abcdef');
			const before = world.doors[doorName].reached;
			assert.equal(await attempt(world.port, urlPath, { cookie: forged }), 401);
			assert.equal(world.doors[doorName].reached, before);
		});

		it(`${doorName}: an unsigned cookie (alg none) is refused`, async () => {
			const unsigned = jwt.sign({ userId: 'user-1', workspaceId: 'ws-1' }, '', { algorithm: 'none' });
			assert.equal(await attempt(world.port, urlPath, { cookie: unsigned }), 401);
		});

		it(`${doorName}: an expired cookie is refused`, async () => {
			const expired = jwt.sign(
				{ userId: 'user-1', workspaceId: 'ws-1', exp: Math.floor(Date.now() / 1000) - 60 },
				SECRET,
			);
			assert.equal(await attempt(world.port, urlPath, { cookie: expired }), 401);
		});

		it(`${doorName}: a good cookie still opens`, async () => {
			const before = world.doors[doorName].reached;
			assert.equal(await attempt(world.port, urlPath, { cookie: good() }), 'open');
			assert.equal(world.doors[doorName].reached, before + 1);
		});

		it(`${doorName}: a good cookie from another site is still refused (403)`, async () => {
			assert.equal(await attempt(world.port, urlPath, { cookie: good(), origin: 'https://evil.example' }), 403);
		});
	}

	it('a cookie with no workspace opens the metadata channel and no room', async () => {
		const noWorkspace = signSession({ userId: 'user-1', role: 'USER' });
		assert.equal(await attempt(world.port, ROOM_PATHS.metadata, { cookie: noWorkspace }), 'open');
		assert.equal(await attempt(world.port, ROOM_PATHS.yjs, { cookie: noWorkspace }), 401);
		assert.equal(await attempt(world.port, ROOM_PATHS.e2ee, { cookie: noWorkspace }), 401);
	});

	it('a path nothing serves is answered 404 instead of left hanging', async () => {
		assert.equal(await attempt(world.port, '/something-else', { cookie: good() }), 404);
		assert.equal(await attempt(world.port, '/e2ee', { cookie: good() }), 404);
	});
});

describe('when a door itself fails', () => {
	it('the socket is dropped and the server carries on', async () => {
		setSigningSecret(SECRET);
		const world = await startServer({
			routes: {
				metadata: () => { throw new Error('boom'); },
				yjs: () => { throw new Error('boom'); },
				e2ee: () => { throw new Error('boom'); },
			},
		});
		try {
			const cookie = signSession({ userId: 'user-1', role: 'USER', workspaceId: 'ws-1' });
			assert.equal(await attempt(world.port, ROOM_PATHS.yjs, { cookie }), 'dropped');
			assert.equal(await attempt(world.port, ROOM_PATHS.yjs), 401, 'still answering afterwards');
		} finally {
			await world.stop();
			setSigningSecret(process.env.AUTH_JWT_SECRET || '');
		}
	});
});

describe('the refusal log', () => {
	it('writes one line per minute however many refusals, and counts every one', async () => {
		setSigningSecret(SECRET);
		let clock = 1_000_000;
		const world = await startServer({ now: () => clock });
		try {
			for (let i = 0; i < 5; i += 1) assert.equal(await attempt(world.port, ROOM_PATHS.yjs), 401);
			assert.equal(world.logged.length, 1, 'the first refusal is written, the next four wait');
			assert.deepEqual(JSON.parse(world.logged[0][1]).refused, { yjs: 1 });

			clock += REFUSAL_LOG_EVERY_MS;
			assert.equal(await attempt(world.port, ROOM_PATHS.metadata), 401);
			assert.equal(world.logged.length, 2);
			assert.deepEqual(JSON.parse(world.logged[1][1]).refused, { yjs: 4, metadata: 1 });
			assert.ok(!world.logged.some(([, details]) => details.includes(SECRET)), 'nothing about the cookie is written');
		} finally {
			await world.stop();
			setSigningSecret(process.env.AUTH_JWT_SECRET || '');
		}
	});
});

describe('the rules', () => {
	it('each door is matched the way the server routes it', () => {
		assert.equal(doorFor('/ws/metadata').name, 'metadata');
		assert.equal(doorFor('/yjs/abc').name, 'yjs');
		assert.equal(doorFor('/e2ee/abc').name, 'e2ee');
		assert.equal(doorFor('/e2ee'), null);
		assert.equal(doorFor('/api/auth/me'), null);
		assert.equal(doorFor(undefined), null);
	});

	it('rooms need a workspace in the cookie, the metadata channel does not', () => {
		const metadata = doorFor('/ws/metadata');
		const yjs = doorFor('/yjs/x');
		assert.equal(mayEnter(metadata, null), false);
		assert.equal(mayEnter(metadata, { userId: '' }), false);
		assert.equal(mayEnter(metadata, { userId: 'u' }), true);
		assert.equal(mayEnter(yjs, { userId: 'u' }), false);
		assert.equal(mayEnter(yjs, { userId: 'u', workspaceId: 'w' }), true);
	});

	it('server.js has exactly one upgrade listener, and it is this one', () => {
		const source = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
		const listeners = source.match(/\.on\(\s*['"]upgrade['"]/g) || [];
		assert.equal(listeners.length, 1, 'another upgrade listener would skip the sign-in check');
		assert.match(source, /server\.on\('upgrade', createUpgradeHandler\(\{/);
		for (const route of ['metadata', 'e2ee', 'yjs']) {
			assert.match(source, new RegExp(`\\n\\t\\t${route}: \\(req, socket, head\\) => \\{`), `${route} is routed through it`);
		}
	});
});
