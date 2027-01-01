'use strict';

// Argon2id off the main thread (src/core/crypto/argon2OffThread.ts, argon2Request.ts, recovery.ts's
// setPassphraseKdfRunner). The worker must give exactly the key the main thread gives, report progress
// lightly, wipe its copy of the passphrase, and never be the reason a phrase can't be opened: a worker
// that can't load hands the work back to this thread. A forged kit's settings are refused before any
// worker sees them.
//
// Run individually:  node --test tests/argon2-worker.test.js

require('ts-node/register/transpile-only');

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const recovery = require('../src/core/crypto/recovery.ts');
const { runArgon2Request } = require('../src/core/crypto/argon2Request.ts');
const { createWorkerKdfRunner } = require('../src/core/crypto/argon2OffThread.ts');
const { CryptoFormatError } = require('../src/core/crypto/errors.ts');

// The floor the kit allows, so each run takes a moment rather than seconds.
const LIGHT = { t: 2, m: 19 * 1024, p: 1 };
const salt = () => new Uint8Array(16).fill(7);
const input = () => ({ password: new TextEncoder().encode('harbor pencil glimpse wagon lunar timber'), salt: salt(), ...LIGHT, dkLen: 32, personalization: new TextEncoder().encode('freeman/e2ee/v1/recovery'), maxmem: 257 * 1024 * 1024 });

/** Stands in for a browser Worker: each message runs the real request handler, a tick later, on a copy. */
function fakeWorker({ failToLoad = false } = {}) {
	const worker = {
		terminated: false,
		posted: [],
		onmessage: null,
		onerror: null,
		postMessage(message) {
			worker.posted.push(message);
			setTimeout(() => {
				if (failToLoad) return worker.onerror?.({ message: 'failed to load' });
				runArgon2Request(structuredClone(message), (reply) => worker.onmessage?.({ data: structuredClone(reply) }));
			}, 0);
		},
		terminate() {
			worker.terminated = true;
		},
	};
	return worker;
}

afterEach(() => recovery.setPassphraseKdfRunner(null));

describe('the request a worker runs', () => {
	it('gives the same key as this thread, with light progress, and wipes its copy of the passphrase', async () => {
		const expected = await recovery.runPassphraseKdfHere(input());
		const request = { id: 1, ...input() };
		const replies = [];
		runArgon2Request(request, (reply) => replies.push(reply));
		const last = replies.at(-1);
		assert.deepEqual([...last.key], [...expected]);
		const progress = replies.filter((reply) => 'progress' in reply).map((reply) => reply.progress);
		assert.ok(progress.length > 10 && progress.length <= 101, `${progress.length} progress messages`);
		assert.ok(progress.every((value, i) => i === 0 || value > progress[i - 1]), 'only ever forwards');
		assert.ok(request.password.every((byte) => byte === 0), 'its copy of the passphrase is wiped');
	});

	it('answers an error instead of throwing', () => {
		const replies = [];
		runArgon2Request({ id: 2, ...input(), maxmem: 1024 }, (reply) => replies.push(reply));
		assert.equal(replies.length, 1);
		assert.equal(replies[0].id, 2);
		assert.equal(typeof replies[0].error, 'string');
	});
});

describe('running it in a worker', () => {
	it('resolves with the worker\u2019s key, passes progress on, and ends the worker', async () => {
		const workers = [];
		const runner = createWorkerKdfRunner(() => {
			const worker = fakeWorker();
			workers.push(worker);
			return worker;
		});
		const seen = [];
		const key = await runner(input(), (fraction) => seen.push(fraction));
		assert.deepEqual([...key], [...(await recovery.runPassphraseKdfHere(input()))]);
		assert.ok(seen.length > 10);
		assert.equal(workers.length, 1);
		assert.equal(workers[0].terminated, true, 'its 64 MiB go back straight away');
	});

	it('a worker that cannot load hands the work back to this thread', async () => {
		let worker;
		const runner = createWorkerKdfRunner(() => (worker = fakeWorker({ failToLoad: true })));
		const key = await runner(input());
		assert.deepEqual([...key], [...(await recovery.runPassphraseKdfHere(input()))]);
		assert.equal(worker.terminated, true);
	});

	it('so does a browser that cannot make one at all', async () => {
		const runner = createWorkerKdfRunner(() => { throw new Error('no workers here'); });
		assert.equal((await runner(input())).length, 32);
	});

	it('an error from the worker is an error, not a key', async () => {
		const runner = createWorkerKdfRunner(() => fakeWorker());
		await assert.rejects(runner({ ...input(), maxmem: 1024 }), CryptoFormatError);
	});

	it('a reply meant for another request is ignored', async () => {
		const worker = fakeWorker();
		const runner = createWorkerKdfRunner(() => worker);
		const pending = runner(input());
		worker.onmessage({ data: { id: 999, key: new Uint8Array(32) } });
		const key = await pending;
		assert.deepEqual([...key], [...(await recovery.runPassphraseKdfHere(input()))]);
	});
});

describe('a recovery kit with the worker registered', () => {
	it('makes and opens a kit exactly as without it', async () => {
		const masterKey = recovery.createRecoveryMasterKey();
		const kit = await recovery.wrapRecoveryMasterKey({ masterKey, passphrase: 'harbor pencil glimpse wagon lunar timber', userId: 'u1' });
		recovery.setPassphraseKdfRunner(createWorkerKdfRunner(() => fakeWorker()));
		const opened = await recovery.openRecoveryKit({ kit, passphrase: '  harbor pencil glimpse wagon lunar timber ', userId: 'u1' });
		assert.deepEqual([...opened], [...masterKey]);
	});

	it("refuses a forged kit's settings before any worker sees them", async () => {
		let asked = 0;
		recovery.setPassphraseKdfRunner(async () => {
			asked += 1;
			return new Uint8Array(32);
		});
		await assert.rejects(recovery.derivePassphraseKey('words', salt(), { t: 2, m: 4 * 1024 * 1024, p: 1 }), CryptoFormatError);
		assert.equal(asked, 0);
	});

	it('a key of the wrong length is refused, and the passphrase bytes it was given are wiped', async () => {
		let given;
		recovery.setPassphraseKdfRunner(async (kdfInput) => {
			given = kdfInput.password;
			return new Uint8Array(16);
		});
		await assert.rejects(recovery.derivePassphraseKey('words', salt(), LIGHT), CryptoFormatError);
		assert.ok(given.every((byte) => byte === 0));
	});
});
