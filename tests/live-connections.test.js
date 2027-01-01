'use strict';

// Whose sockets are open, so a change to their access closes them (server/liveConnections.js). The
// case that used to slip through: a socket still being let in, its access check and its room's load
// waiting on the database, when that person's access changed. Nothing knew it was there, so it
// opened on the answer from before the change.
//
// Run individually:  node --test tests/live-connections.test.js

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { randomUUID } = require('node:crypto');
const { CHECK_AGAIN_CODE, accessChanged, closeConnectionsOf, trackConnection } = require('../server/liveConnections');

/** A stand-in for a ws socket: what the tracker touches, and a record of how it was closed. */
function socket() {
	const conn = new EventEmitter();
	conn.readyState = 1;
	conn.closes = [];
	conn.close = (code, reason) => {
		conn.closes.push({ code, reason });
		conn.readyState = 2;
	};
	conn.finish = () => {
		conn.readyState = 3;
		conn.emit('close');
	};
	return conn;
}

describe('a socket still being let in', () => {
	it('is closed by a change to that person\'s access in any workspace, to be checked again', () => {
		const user = randomUUID();
		const conn = socket();
		trackConnection(conn, { userId: user, kind: 'yjs', room: null, pending: true });
		assert.equal(accessChanged(user, randomUUID()), 1);
		assert.deepEqual(conn.closes, [{ code: CHECK_AGAIN_CODE, reason: 'access-changed' }]);
	});

	it('is closed when they are signed out everywhere', () => {
		const user = randomUUID();
		const conn = socket();
		trackConnection(conn, { userId: user, kind: 'yjs', room: null, pending: true });
		assert.equal(closeConnectionsOf(user, { reason: 'session-ended' }), 1);
	});

	it('once in its room, only a change in that room\'s workspace closes it, and only once', () => {
		const user = randomUUID();
		const ws = randomUUID();
		const conn = socket();
		trackConnection(conn, { userId: user, kind: 'yjs', room: null, pending: true });
		trackConnection(conn, { userId: user, kind: 'yjs', room: `${ws}:note` });
		assert.equal(accessChanged(user, randomUUID()), 0, 'another workspace');
		assert.equal(accessChanged(user, ws), 1, 'tracked twice, still one socket');
		assert.equal(conn.closes.length, 1);
	});

	it('leaves the list when it closes', () => {
		const user = randomUUID();
		const conn = socket();
		trackConnection(conn, { userId: user, kind: 'yjs', room: null, pending: true });
		conn.finish();
		assert.equal(closeConnectionsOf(user), 0);
	});

	it('is not listed at all if it had already gone', () => {
		const user = randomUUID();
		const conn = socket();
		conn.readyState = 3;
		trackConnection(conn, { userId: user, kind: 'yjs', room: null, pending: true });
		assert.equal(closeConnectionsOf(user), 0);
		assert.equal(conn.listenerCount('close'), 0);
	});

	it('somebody else\'s access change leaves it alone', () => {
		const conn = socket();
		trackConnection(conn, { userId: randomUUID(), kind: 'yjs', room: null, pending: true });
		assert.equal(accessChanged(randomUUID(), randomUUID()), 0);
		assert.deepEqual(conn.closes, []);
	});
});

// The /yjs door lives in server.js, which can't be started from a test. What matters is the order:
// the socket is tracked before the first thing that waits.
describe('the /yjs door', () => {
	it('tracks a socket before its checks wait on the database', () => {
		const source = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
		const handler = source.slice(source.indexOf("wss.on('connection'"));
		const setup = handler.indexOf('// ── Yjs WebSocket setup');
		assert.ok(setup > 0, 'the setup block is where it was');
		const body = handler.slice(setup);
		const tracked = body.indexOf("trackConnection(conn, { userId: session.userId, kind: 'yjs', room: null, pending: true });");
		const firstWait = body.indexOf('await ');
		assert.ok(tracked > 0, 'tracked as pending');
		assert.ok(tracked < firstWait, 'before the first await');
	});
});
