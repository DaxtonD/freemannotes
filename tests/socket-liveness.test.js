'use strict';

// Noticing a socket that says it's open and isn't (socketLiveness.ts): ask, and if nothing comes
// back, it's dead. What a phone has after the background or a change of network.

require('ts-node/register/transpile-only');

const { describe, it, mock } = require('node:test');
const assert = require('node:assert/strict');
const { createSocketLiveness } = require('../src/core/socketLiveness.ts');

function setup() {
	mock.timers.enable({ apis: ['setTimeout'] });
	const calls = { dead: 0, sent: 0 };
	const liveness = createSocketLiveness({ timeoutMs: 100, onDead: () => { calls.dead += 1; } });
	return { calls, liveness, send: () => { calls.sent += 1; } };
}

describe('socket liveness', () => {
	it('anything arriving in time means it is alive', () => {
		const { calls, liveness, send } = setup();
		liveness.ask(send);
		liveness.heard();
		mock.timers.tick(1000);
		assert.deepEqual(calls, { dead: 0, sent: 1 });
		mock.timers.reset();
	});

	it('silence means it is dead, said once', () => {
		const { calls, liveness, send } = setup();
		liveness.ask(send);
		liveness.ask(send);
		mock.timers.tick(1000);
		assert.deepEqual(calls, { dead: 1, sent: 1 });
		mock.timers.reset();
	});

	it('a socket that will not even send is dead at once', () => {
		const { calls, liveness } = setup();
		liveness.ask(() => { throw new Error('closed'); });
		assert.equal(calls.dead, 1);
		mock.timers.tick(1000);
		assert.equal(calls.dead, 1);
		mock.timers.reset();
	});

	it('stopping (signed out, page closed) asks nothing more of it', () => {
		const { calls, liveness, send } = setup();
		liveness.ask(send);
		liveness.stop();
		mock.timers.tick(1000);
		assert.equal(calls.dead, 0);
		mock.timers.reset();
	});
});
