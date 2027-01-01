'use strict';

// Noticing a sign-in the server stopped accepting (src/core/signInWatch.ts). A refused socket looks
// exactly like a server that's down, so the app asks, and only the server's own "nobody" signs
// anyone out. Offline, a proxy's error page or a Cloudflare challenge never does.
//
// Run individually:  node --test tests/sign-in-watch.test.js

require('ts-node/register/transpile-only');

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// src/core/network.ts pulls in the debug logger, which only loads in a browser: stand its fetch
// helper in with one that passes straight to the fetch each test sets, keeping what it was asked.
const networkPath = path.join(__dirname, '..', 'src', 'core', 'network.ts');
require.cache[networkPath] = {
	id: networkPath,
	filename: networkPath,
	loaded: true,
	exports: {
		fetchWithTimeout: async (input, init = {}) => {
			assert.ok(init.timeoutMs > 0, 'the question has a timeout');
			return globalThis.fetch(input, init);
		},
	},
};

const { createSignInWatch, askWhoIsSignedIn } = require('../src/core/signInWatch.ts');

/** A watch whose questions are answered by the test, one at a time. */
function setup() {
	const questions = [];
	const calls = { signedOut: 0 };
	const watch = createSignInWatch({
		ask: () => new Promise((resolve, reject) => questions.push({ resolve, reject })),
		onSignedOut: () => { calls.signedOut += 1; },
	});
	const answer = async (value) => {
		const question = questions.shift();
		assert.ok(question, 'a question was asked');
		question.resolve(value);
		await new Promise((resolve) => setImmediate(resolve));
	};
	return { watch, questions, calls, answer };
}

describe('the sign-in watch', () => {
	it('a connection that never opened makes it ask, once at a time', () => {
		const { watch, questions } = setup();
		watch.failedBeforeOpen();
		watch.failedBeforeOpen();
		watch.failedBeforeOpen();
		assert.equal(questions.length, 1, 'failures while the question is out ask nothing more');
	});

	it('"nobody is signed in" goes to the sign-in screen, said once', async () => {
		const { watch, questions, calls, answer } = setup();
		watch.failedBeforeOpen();
		await answer('signed-out');
		assert.equal(calls.signedOut, 1);
		watch.failedBeforeOpen();
		watch.failedBeforeOpen();
		assert.equal(questions.length, 0, 'not asked again before anything opens');
		assert.equal(calls.signedOut, 1);
	});

	it('"you are signed in" stops the questions until a socket opens', async () => {
		const { watch, questions, calls, answer } = setup();
		watch.failedBeforeOpen();
		await answer('signed-in');
		watch.failedBeforeOpen();
		watch.failedBeforeOpen();
		assert.equal(questions.length, 0, 'a real network problem: no question per retry');
		watch.opened();
		watch.failedBeforeOpen();
		assert.equal(questions.length, 1, 'after an open, a new run of failures asks again');
		assert.equal(calls.signedOut, 0);
	});

	it('no answer is never taken as signed out, and the next failure asks again', async () => {
		const { watch, questions, calls, answer } = setup();
		watch.failedBeforeOpen();
		await answer('no-answer');
		watch.failedBeforeOpen();
		assert.equal(questions.length, 1);
		questions.shift().reject(new Error('offline'));
		await new Promise((resolve) => setImmediate(resolve));
		watch.failedBeforeOpen();
		assert.equal(questions.length, 1, 'a question that threw counts as no answer');
		assert.equal(calls.signedOut, 0);
	});

	it('a server restarting with a new signing secret: down, down, down, then refused', async () => {
		// The first failures happen while it's down, so they get no answer. The one that can be
		// refused comes after: giving up after one question would miss it, and the device would
		// retry for ever, as before.
		const { watch, calls, answer } = setup();
		for (let i = 0; i < 3; i += 1) {
			watch.failedBeforeOpen();
			await answer('no-answer');
		}
		watch.failedBeforeOpen();
		await answer('signed-out');
		assert.equal(calls.signedOut, 1);
	});

	it('a socket that opens while the question is out wins over the answer', async () => {
		const { watch, calls, answer, questions } = setup();
		watch.failedBeforeOpen();
		watch.opened();
		await answer('signed-out');
		assert.equal(calls.signedOut, 0, 'the cookie just worked, whatever that answer says');
		watch.failedBeforeOpen();
		assert.equal(questions.length, 1, 'and the stale answer did not stop the next question');
	});

	it('stopped: asks nothing, and an answer arriving afterwards does nothing', async () => {
		const { watch, calls, answer, questions } = setup();
		watch.failedBeforeOpen();
		watch.stop();
		await answer('signed-out');
		watch.failedBeforeOpen();
		assert.equal(questions.length, 0);
		assert.equal(calls.signedOut, 0);
	});
});

describe('asking the server who is signed in', () => {
	const realFetch = globalThis.fetch;
	afterEach(() => {
		globalThis.fetch = realFetch;
	});

	function serverSays(status, contentType, body) {
		globalThis.fetch = async (url, init) => {
			assert.match(String(url), /^\/api\/auth\/me\?deviceId=dev%201$/);
			assert.equal(init.credentials, 'include');
			return new Response(body, { status, headers: contentType ? { 'content-type': contentType } : {} });
		};
	}

	it('a user in the answer: signed in', async () => {
		serverSays(200, 'application/json', JSON.stringify({ authenticated: true, user: { id: 'u1' }, workspaceId: 'w1' }));
		assert.equal(await askWhoIsSignedIn('dev 1'), 'signed-in');
	});

	it("the server's own \"nobody\": signed out", async () => {
		serverSays(200, 'application/json; charset=utf-8', JSON.stringify({ authenticated: false, user: null, workspaceId: null }));
		assert.equal(await askWhoIsSignedIn('dev 1'), 'signed-out');
		serverSays(401, 'application/json', JSON.stringify({ error: 'Unauthorized' }));
		assert.equal(await askWhoIsSignedIn('dev 1'), 'signed-out');
	});

	it("anything that isn't the server's word: no answer", async () => {
		serverSays(403, 'text/html', '<html>Just a moment...</html>'); // Cloudflare challenge
		assert.equal(await askWhoIsSignedIn('dev 1'), 'no-answer');
		serverSays(502, 'text/html', '<html>Bad gateway</html>'); // the proxy, server restarting
		assert.equal(await askWhoIsSignedIn('dev 1'), 'no-answer');
		serverSays(200, 'text/html', '<html>Sign in to the hotel wifi</html>'); // captive portal
		assert.equal(await askWhoIsSignedIn('dev 1'), 'no-answer');
		serverSays(200, 'application/json', '{not json');
		assert.equal(await askWhoIsSignedIn('dev 1'), 'no-answer');
		serverSays(200, 'application/json', 'null');
		assert.equal(await askWhoIsSignedIn('dev 1'), 'no-answer');
	});

	it('offline (the request throws): no answer', async () => {
		globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
		assert.equal(await askWhoIsSignedIn('dev 1'), 'no-answer');
	});
});

describe('the app uses it on the metadata socket', () => {
	const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'App.tsx'), 'utf8');

	it('an open tells the watch, a close that never opened asks, and cleanup stops it', () => {
		assert.match(source, /opened = true;\s*\n\s*signInWatch\.opened\(\);/);
		assert.match(source, /if \(!opened && !disposed\) signInWatch\.failedBeforeOpen\(\);/);
		assert.match(source, /liveness\.stop\(\);\s*\n\s*signInWatch\.stop\(\);/);
	});

	it('"nobody" goes through probeSession without signing out on a failed request', () => {
		assert.match(source, /onSignedOut: \(\) => \{\s*\n\s*void probeSessionRef\.current\?\.\(\{ allowOfflineRestore: true \}\);/);
	});
});
