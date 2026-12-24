'use strict';

// server/outboundFetch.js guards every request the server makes to an address a user typed
// (link previews, "add image from URL"). Reported 2026-12-22: both used to fetch anything,
// including the server's own machine and the home network around it. These tests pin the
// guard down so it can't quietly loosen.
//
// The live tests run a real HTTP server on 127.0.0.1. Loopback is exactly what the guard
// refuses, so they pass a test-only address policy (only 127.0.0.1 counts as "public")
// and a fake DNS that maps made-up names to addresses. Nothing leaves this machine.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const zlib = require('node:zlib');

const {
	MAX_REDIRECTS,
	UNREACHABLE_MESSAGE,
	classifyAddress,
	fetchUserUrl,
	isAddressAllowed,
} = require('../server/outboundFetch');
const { resolveNoteLinkPreview } = require('../server/noteLinkPreview');

// ── Address table ───────────────────────────────────────────────────────────

const LOCAL = [
	'127.0.0.1', '127.255.255.254', '0.0.0.0', '169.254.169.254', '224.0.0.1', '255.255.255.255',
	'192.0.0.170', '192.0.2.1', '198.51.100.7', '203.0.113.9',
	'::', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::7f00:1', '2002:7f00:1::',
	'::ffff:169.254.169.254', 'fe80::1', 'ff02::1', '2001:0:4136:e378:8000:63bf:3fff:fdd2', '2001:db8::1',
	'not-an-ip', '', '999.1.1.1',
];
const PRIVATE = [
	'10.0.0.1', '10.255.255.255', '172.16.0.1', '172.31.255.255', '192.168.1.1', '100.64.0.1',
	'100.127.255.255', '198.18.0.1', 'fd00::1', 'fc12:3456::1', 'fec0::1', '::ffff:192.168.1.1',
	'::ffff:c0a8:101', '64:ff9b::c0a8:101', '2002:c0a8:101::1', '64:ff9b:1::1',
];
const PUBLIC = [
	'8.8.8.8', '1.1.1.1', '172.15.255.255', '172.32.0.1', '100.63.255.255', '100.128.0.1',
	'192.169.0.1', '11.0.0.1', '2606:4700:4700::1111', '2a00:1450:4001::200e', '::ffff:8.8.8.8',
	'64:ff9b::808:808', '2002:808:808::1',
];

test('every address lands in the right class', () => {
	for (const address of LOCAL) assert.equal(classifyAddress(address), 'local', address);
	for (const address of PRIVATE) assert.equal(classifyAddress(address), 'private', address);
	for (const address of PUBLIC) assert.equal(classifyAddress(address), 'public', address);
});

test('private addresses need the operator to opt in; local ones never pass', () => {
	for (const address of PRIVATE) {
		assert.equal(isAddressAllowed(address, { allowPrivateNetwork: false }), false, address);
		assert.equal(isAddressAllowed(address, { allowPrivateNetwork: true }), true, address);
	}
	for (const address of LOCAL) {
		assert.equal(isAddressAllowed(address, { allowPrivateNetwork: true }), false, address);
	}
	for (const address of PUBLIC) {
		assert.equal(isAddressAllowed(address, { allowPrivateNetwork: false }), true, address);
	}
});

test('ALLOW_PRIVATE_NETWORK_FETCH is read from the environment, off unless set', () => {
	const before = process.env.ALLOW_PRIVATE_NETWORK_FETCH;
	try {
		delete process.env.ALLOW_PRIVATE_NETWORK_FETCH;
		assert.equal(isAddressAllowed('192.168.1.1'), false);
		process.env.ALLOW_PRIVATE_NETWORK_FETCH = 'true';
		assert.equal(isAddressAllowed('192.168.1.1'), true);
		assert.equal(isAddressAllowed('127.0.0.1'), false);
		process.env.ALLOW_PRIVATE_NETWORK_FETCH = 'nope';
		assert.equal(isAddressAllowed('192.168.1.1'), false);
	} finally {
		if (before === undefined) delete process.env.ALLOW_PRIVATE_NETWORK_FETCH;
		else process.env.ALLOW_PRIVATE_NETWORK_FETCH = before;
	}
});

// ── Refused before anything is sent ─────────────────────────────────────────

function countingLookup(map = {}) {
	const calls = [];
	const lookup = async (host) => {
		calls.push(host);
		const answer = map[host];
		if (typeof answer === 'function') return answer(calls.length);
		if (!answer) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: 'ENOTFOUND' });
		return answer;
	};
	return { lookup, calls };
}

// The list from the report, plus the spellings URL parsers turn into 127.0.0.1.
const BLOCKED_URLS = [
	'http://127.0.0.1:8080/admin',
	'http://localhost/status',
	'http://anything.localhost/',
	'http://169.254.169.254/latest/meta-data/',
	'http://10.0.0.1/',
	'http://192.168.1.1/',
	'http://172.16.0.1/',
	'http://[::1]/',
	'http://[::ffff:127.0.0.1]/',
	'http://0.0.0.0/',
	'http://100.64.0.1/',
	'http://2130706433/',
	'http://0x7f.0.0.1/',
	'http://127.1/',
	'http://017700000001/',
	'http://[64:ff9b::7f00:1]/',
	'https://user:secret@example.com/',
];

test('local, private and disguised addresses are refused without asking DNS or connecting', async () => {
	const { lookup, calls } = countingLookup();
	for (const target of BLOCKED_URLS) {
		await assert.rejects(
			() => fetchUserUrl(target, { lookup, allowPrivateNetwork: false, timeoutMs: 2000 }),
			(error) => error.code === 'UNREACHABLE' && error.message === UNREACHABLE_MESSAGE,
			target,
		);
	}
	assert.deepEqual(calls, [], 'none of these should have needed a DNS lookup');
});

test('only http and https are fetched', async () => {
	for (const target of ['file:///etc/passwd', 'ftp://example.com/', 'gopher://example.com/', 'data:text/html,hi', 'nonsense']) {
		await assert.rejects(() => fetchUserUrl(target, { timeoutMs: 2000 }), (error) => error.code === 'INVALID_URL', target);
	}
});

test('a name is refused when ANY of its addresses is private', async () => {
	const { lookup } = countingLookup({
		'intranet.example': [{ address: '10.0.0.5', family: 4 }],
		'mixed.example': [{ address: '8.8.8.8', family: 4 }, { address: '127.0.0.1', family: 4 }],
		'v6.example': [{ address: 'fd00::5', family: 6 }],
	});
	for (const target of ['http://intranet.example/', 'http://mixed.example/', 'http://v6.example/']) {
		await assert.rejects(
			() => fetchUserUrl(target, { lookup, allowPrivateNetwork: false, timeoutMs: 2000 }),
			(error) => error.code === 'UNREACHABLE' && error.message === UNREACHABLE_MESSAGE && /blocked address/.test(error.detail),
			target,
		);
	}
});

test('a name that does not resolve fails with the same message as a blocked one', async () => {
	// Otherwise the error text would say which internal names (gotenberg, postgres, nas.lan)
	// exist on the server's network.
	const { lookup } = countingLookup({ 'internal.example': [{ address: '172.18.0.4', family: 4 }] });
	const errors = [];
	for (const target of ['http://internal.example/', 'http://nothing-here.example/']) {
		await fetchUserUrl(target, { lookup, allowPrivateNetwork: false, timeoutMs: 2000 }).catch((error) => errors.push(error));
	}
	assert.equal(errors.length, 2);
	assert.equal(errors[0].message, errors[1].message);
	assert.equal(errors[0].code, errors[1].code);
});

// ── Live, against a loopback server ─────────────────────────────────────────

const TEST_POLICY = (address) => address === '127.0.0.1';

function startServer(handler) {
	return new Promise((resolve) => {
		const seen = [];
		const timers = new Set();
		const server = http.createServer((req, res) => {
			seen.push({ path: req.url, host: req.headers.host });
			handler(req, res, timers);
		});
		server.listen(0, '127.0.0.1', () => {
			resolve({
				port: server.address().port,
				seen,
				close: () => new Promise((done) => {
					for (const timer of timers) clearInterval(timer);
					server.closeAllConnections();
					server.close(() => done());
				}),
			});
		});
	});
}

const PAGE = '<html><head><title>Hello</title><meta name="description" content="A page"></head><body><main><p>Body text</p></main></body></html>';

function routes(req, res, timers) {
	const send = (status, headers, body) => {
		res.writeHead(status, headers);
		res.end(body);
	};
	switch (req.url) {
		case '/page': return send(200, { 'content-type': 'text/html; charset=utf-8' }, PAGE);
		case '/to-internal': return send(302, { location: `http://internal.test:${req.socket.localPort}/secret` }, '');
		case '/to-loopback-literal': return send(301, { location: `http://[::1]:${req.socket.localPort}/secret` }, '');
		case '/r1': return send(302, { location: '/r2' }, '');
		case '/r2': return send(307, { location: '/page' }, '');
		case '/loop': return send(302, { location: '/loop' }, '');
		case '/missing': return send(404, { 'content-type': 'text/html' }, 'nope');
		case '/json': return send(200, { 'content-type': 'application/json' }, '{"a":1}');
		case '/big': return send(200, { 'content-type': 'text/html' }, `<html><head><title>Big</title></head><body>${'x'.repeat(50_000)}</body></html>`);
		case '/declared-huge': {
			res.writeHead(200, { 'content-type': 'image/png', 'content-length': String(500 * 1024 * 1024) });
			res.write(Buffer.alloc(16));
			return undefined;
		}
		case '/gzip': return send(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' }, zlib.gzipSync(PAGE));
		case '/bomb': return send(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' }, zlib.gzipSync(Buffer.alloc(5 * 1024 * 1024)));
		case '/drip': {
			res.writeHead(200, { 'content-type': 'text/html' });
			const timer = setInterval(() => res.write('x'), 100);
			timers.add(timer);
			res.on('close', () => clearInterval(timer));
			return undefined;
		}
		case '/thin': return send(200, { 'content-type': 'text/html' }, '<html><head><title>Thin</title></head><body><p>Short.</p></body></html>');
		default: return send(404, {}, '');
	}
}

function liveOptions(port, extra = {}) {
	const { lookup, calls } = countingLookup({
		'public.test': [{ address: '127.0.0.1', family: 4 }],
		'internal.test': [{ address: '10.0.0.5', family: 4 }],
		...(extra.dns || {}),
	});
	return {
		calls,
		options: {
			lookup,
			isAddressAllowed: TEST_POLICY,
			timeoutMs: 3000,
			maxBytes: 1024 * 1024,
			...extra.options,
		},
		url: (pathname) => `http://public.test:${port}${pathname}`,
	};
}

test('fetches a page by the checked address while still sending the real host name', async (t) => {
	const server = await startServer(routes);
	t.after(server.close);
	const { options, url } = liveOptions(server.port);
	const result = await fetchUserUrl(url('/page'), options);
	assert.equal(result.status, 200);
	assert.match(result.body.toString('utf8'), /Body text/);
	assert.equal(result.url, url('/page'));
	assert.equal(server.seen[0].host, `public.test:${server.port}`);
});

test('a redirect into a private address is refused before it is followed', async (t) => {
	const server = await startServer(routes);
	t.after(server.close);
	for (const pathname of ['/to-internal', '/to-loopback-literal']) {
		const { options, url } = liveOptions(server.port);
		await assert.rejects(() => fetchUserUrl(url(pathname), options), (error) => error.code === 'UNREACHABLE', pathname);
	}
	assert.equal(server.seen.some((entry) => entry.path === '/secret'), false);
});

test('ordinary redirect chains are followed, loops are cut off', async (t) => {
	const server = await startServer(routes);
	t.after(server.close);
	const chain = liveOptions(server.port);
	const result = await fetchUserUrl(chain.url('/r1'), chain.options);
	assert.equal(result.url, chain.url('/page'));
	assert.deepEqual(chain.calls, ['public.test', 'public.test', 'public.test'], 'every hop is checked again');

	const loop = liveOptions(server.port);
	const before = server.seen.length;
	await assert.rejects(() => fetchUserUrl(loop.url('/loop'), loop.options), (error) => error.code === 'TOO_MANY_REDIRECTS');
	assert.equal(server.seen.length - before, MAX_REDIRECTS + 1);
});

test('the HTTP client connects to the address that was checked, not a second DNS answer', async (t) => {
	// DNS rebinding: the first answer is "public", any later one is private. A guard that
	// checks a name and then lets the HTTP client look it up again connects to the second.
	const server = await startServer(routes);
	t.after(server.close);
	const rebinding = liveOptions(server.port, {
		dns: {
			'public.test': (callNumber) => (callNumber === 1
				? [{ address: '127.0.0.1', family: 4 }]
				: [{ address: '10.0.0.5', family: 4 }]),
		},
	});
	const result = await fetchUserUrl(rebinding.url('/page'), rebinding.options);
	assert.equal(result.status, 200);
	assert.equal(rebinding.calls.length, 1);
});

test('one deadline covers the whole request, even a server dripping a byte at a time', async (t) => {
	const server = await startServer(routes);
	t.after(server.close);
	const { options, url } = liveOptions(server.port, { options: { timeoutMs: 600 } });
	const started = Date.now();
	await assert.rejects(() => fetchUserUrl(url('/drip'), options), (error) => error.code === 'TIMEOUT');
	assert.ok(Date.now() - started < 2500, `took ${Date.now() - started} ms`);
});

test('bodies are capped: truncated for HTML, refused for images, counted after decompression', async (t) => {
	const server = await startServer(routes);
	t.after(server.close);
	const truncating = liveOptions(server.port, { options: { maxBytes: 10_240, overflow: 'truncate' } });
	const big = await fetchUserUrl(truncating.url('/big'), truncating.options);
	assert.equal(big.body.length, 10_240);
	assert.equal(big.truncated, true);

	const refusing = liveOptions(server.port, { options: { maxBytes: 10_240, overflow: 'error', tooLargeMessage: 'Image URL is too large' } });
	await assert.rejects(() => fetchUserUrl(refusing.url('/big'), refusing.options), (error) => error.code === 'TOO_LARGE' && error.message === 'Image URL is too large');
	await assert.rejects(() => fetchUserUrl(refusing.url('/declared-huge'), refusing.options), (error) => error.code === 'TOO_LARGE');

	const bomb = liveOptions(server.port, { options: { maxBytes: 64 * 1024, overflow: 'error' } });
	await assert.rejects(() => fetchUserUrl(bomb.url('/bomb'), bomb.options), (error) => error.code === 'TOO_LARGE');

	const gzip = liveOptions(server.port);
	const unzipped = await fetchUserUrl(gzip.url('/gzip'), gzip.options);
	assert.equal(unzipped.body.toString('utf8'), PAGE);
});

test('wrong content types and error statuses are refused', async (t) => {
	const server = await startServer(routes);
	t.after(server.close);
	const { options, url } = liveOptions(server.port, {
		options: {
			expectContentType: (contentType) => contentType.includes('text/html'),
			unexpectedContentTypeMessage: 'URL did not return HTML content',
		},
	});
	await assert.rejects(() => fetchUserUrl(url('/json'), options), (error) => error.code === 'CONTENT_TYPE' && error.message === 'URL did not return HTML content');
	await assert.rejects(() => fetchUserUrl(url('/missing'), options), (error) => error.code === 'HTTP_STATUS');
});

// ── Link previews ───────────────────────────────────────────────────────────

test('link previews refuse every address on the report\'s list', async () => {
	for (const target of BLOCKED_URLS) {
		await assert.rejects(
			() => resolveNoteLinkPreview(target, { timeoutMs: 2000, fetchOptions: { allowPrivateNetwork: false } }),
			(error) => error.message === UNREACHABLE_MESSAGE,
			target,
		);
	}
});

test('a preview reads the page exactly once, fallback parser included', async (t) => {
	// The thin page sends resolveNoteLinkPreview into its article-extractor fallback, which
	// used to call extract(url) and fetch the page a second time with no checks at all.
	const server = await startServer(routes);
	t.after(server.close);
	const { options, url } = liveOptions(server.port);
	const preview = await resolveNoteLinkPreview(url('/thin'), { timeoutMs: 3000, fetchOptions: options });
	assert.equal(preview.title, 'Thin');
	assert.equal(preview.hostname, 'public.test');
	assert.equal(server.seen.filter((entry) => entry.path === '/thin').length, 1);
});

// ── Tripwire ────────────────────────────────────────────────────────────────

test('nothing in server/ fetches a URL without going through outboundFetch', () => {
	// The fixed addresses the server is allowed to call directly. Anything new that fetches
	// should either be on this list for a good reason or go through fetchUserUrl.
	const allowed = new Map([
		['pushService.js', 'Google OAuth and FCM, fixed googleapis.com addresses'],
		['documentConverter.js', 'Gotenberg at the operator\u2019s GOTENBERG_URL'],
		['waitForServer.js', 'the startup health check on this server\u2019s own port'],
		['outboundFetch.js', 'the guard itself'],
	]);
	const serverDir = path.join(__dirname, '..', 'server');
	const offenders = [];
	const files = [path.join(__dirname, '..', 'server.js'), ...fs.readdirSync(serverDir).filter((name) => name.endsWith('.js')).map((name) => path.join(serverDir, name))];
	for (const file of files) {
		if (allowed.has(path.basename(file))) continue;
		const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
		lines.forEach((line, index) => {
			const code = line.replace(/\/\/.*$/, '');
			if (/^\s*\*/.test(line)) return;
			if (/\bfetch\s*\(|\bhttps?\.(get|request)\s*\(|\bextract\s*\(/.test(code)) {
				offenders.push(`${path.relative(path.join(__dirname, '..'), file)}:${index + 1}: ${line.trim()}`);
			}
		});
	}
	assert.deepEqual(offenders, []);
});
