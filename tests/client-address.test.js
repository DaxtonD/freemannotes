'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { clientAddresses, readTrustedProxyCount } = require('../server/clientAddress');
const { cleanAddress, isCloudflareAddress, networkOf } = require('../server/ipAddress');
const { createRateLimiter } = require('../server/rateLimit');

// Who a request is from, on every kind of setup people run this on. The visitor can write any header
// they like, so each setup is also tried with a visitor who does, and what matters is that they can't
// end up as only an address of their choosing.

const VISITOR = '203.0.115.7';
const MADE_UP = '1.2.3.4';
const EDGE = '172.69.10.20'; // Cloudflare
const PROXY = '172.18.0.4'; // a container on the same machine
const TUNNEL = '172.18.0.5';

const request = (remoteAddress, headers = {}) => ({ socket: { remoteAddress }, headers });
const seen = (remoteAddress, headers, count = null) => clientAddresses(request(remoteAddress, headers), count);

describe('who a request is from, with nothing set up', () => {
	const setups = [
		['straight from the internet', VISITOR, {}, [VISITOR]],
		['straight from the internet, IPv4 on an IPv6 socket', `::ffff:${VISITOR}`, {}, [VISITOR]],
		['on the same network, no proxy', '192.168.1.50', {}, ['192.168.1.50']],
		['one proxy', PROXY, { 'x-forwarded-for': VISITOR }, [VISITOR]],
		['one proxy that adds a port', PROXY, { 'x-forwarded-for': `${VISITOR}:51234` }, [VISITOR]],
		['Cloudflare, then a proxy', PROXY, { 'x-forwarded-for': `${VISITOR}, ${EDGE}`, 'cf-connecting-ip': VISITOR }, [VISITOR]],
		['Cloudflare, then a proxy that starts the list again', PROXY, { 'x-forwarded-for': EDGE, 'cf-connecting-ip': VISITOR }, [VISITOR]],
		['Cloudflare straight to the app', EDGE, { 'x-forwarded-for': VISITOR, 'cf-connecting-ip': VISITOR }, [VISITOR]],
		['a Cloudflare Tunnel', TUNNEL, { 'x-forwarded-for': VISITOR, 'cf-connecting-ip': VISITOR }, [VISITOR]],
	];
	for (const [name, peer, headers, expected] of setups) {
		it(name, () => assert.deepEqual(seen(peer, headers), expected));
	}
});

describe('a visitor who makes up headers', () => {
	const tries = [
		['straight from the internet', VISITOR, { 'x-forwarded-for': MADE_UP, 'cf-connecting-ip': MADE_UP }],
		['one proxy', PROXY, { 'x-forwarded-for': `${MADE_UP}, ${VISITOR}` }],
		['one proxy, pretending to come through Cloudflare', PROXY, { 'x-forwarded-for': `${MADE_UP}, ${VISITOR}`, 'cf-connecting-ip': MADE_UP }],
		['Cloudflare, then a proxy', PROXY, { 'x-forwarded-for': `${MADE_UP}, ${VISITOR}, ${EDGE}`, 'cf-connecting-ip': VISITOR }],
		// Nginx Proxy Manager believes X-Real-IP from Cloudflare, so it adds what the visitor wrote.
		['Cloudflare, then Nginx Proxy Manager, with X-Real-IP', PROXY, { 'x-forwarded-for': `${VISITOR}, ${MADE_UP}`, 'cf-connecting-ip': VISITOR }],
		['a Cloudflare Tunnel, then a proxy', PROXY, { 'x-forwarded-for': `${MADE_UP}, ${VISITOR}, ${TUNNEL}`, 'cf-connecting-ip': VISITOR }],
	];
	for (const [name, peer, headers] of tries) {
		it(`still counts as something they didn't choose: ${name}`, () => {
			const addresses = seen(peer, headers);
			assert.ok(addresses.includes(VISITOR), `${JSON.stringify(addresses)} should include their own address`);
		});
	}

	it('gets the same limit as anybody, whatever they send', () => {
		for (const [, peer, headers] of tries) {
			const limiter = createRateLimiter({ windowMs: 60_000, max: 5 });
			const answers = Array.from({ length: 8 }, (_, i) => {
				const swap = (text) => text?.replace(MADE_UP, `1.2.3.${i}`);
				return limiter.allowRequest(request(peer, { 'x-forwarded-for': swap(headers['x-forwarded-for']), 'cf-connecting-ip': swap(headers['cf-connecting-ip']) }));
			});
			assert.deepEqual(answers, [true, true, true, true, true, false, false, false]);
		}
	});
});

describe('TRUSTED_PROXY_COUNT', () => {
	it('counts back from our end of the list, where the visitor can\'t reach', () => {
		const list = { 'x-forwarded-for': `${MADE_UP}, ${VISITOR}, 198.18.0.9`, 'cf-connecting-ip': MADE_UP };
		assert.deepEqual(seen(PROXY, list, 0), [PROXY]);
		assert.deepEqual(seen(PROXY, list, 1), ['198.18.0.9']);
		assert.deepEqual(seen(PROXY, list, 2), [VISITOR]);
	});

	it('0 means no header counts, for an app reached directly through Docker', () => {
		assert.deepEqual(seen('172.17.0.1', { 'x-forwarded-for': MADE_UP }, 0), ['172.17.0.1']);
	});

	it('survives a shorter list than expected, and nonsense in it', () => {
		assert.deepEqual(seen(PROXY, {}, 2), [PROXY]);
		assert.deepEqual(seen(PROXY, { 'x-forwarded-for': 'unknown' }, 1), [PROXY]);
		assert.deepEqual(seen(PROXY, { 'x-forwarded-for': '<script>, ,' }), [PROXY]);
	});

	it('is worked out from the request when it isn\'t set, or isn\'t a number', (t) => {
		const warnings = t.mock.method(console, 'warn', () => undefined);
		assert.equal(readTrustedProxyCount(''), null);
		assert.equal(readTrustedProxyCount(undefined), null);
		assert.equal(warnings.mock.callCount(), 0);
		assert.equal(readTrustedProxyCount('0'), 0);
		assert.equal(readTrustedProxyCount(' 2 '), 2);
		assert.equal(readTrustedProxyCount('true'), null);
		assert.equal(readTrustedProxyCount('-1'), null);
		assert.equal(warnings.mock.callCount(), 2);
	});
});

describe('reading addresses', () => {
	it('writes each one a single way', () => {
		assert.equal(cleanAddress('::FFFF:10.0.0.1'), '10.0.0.1');
		assert.equal(cleanAddress('[2001:DB8::1]:443'), cleanAddress('2001:db8:0:0:0:0:0:1'));
		for (const text of ['', 'unknown', '999.1.1.1', '1.2.3', null, undefined]) assert.equal(cleanAddress(text), null);
	});

	it('counts an IPv6 connection once, however many addresses it has', () => {
		assert.equal(networkOf('2607:fea8:1:2::1'), networkOf('2607:fea8:1:2:ffff:ffff:ffff:ffff'));
		assert.notEqual(networkOf('2607:fea8:1:2::1'), networkOf('2607:fea8:1:3::1'));
		assert.equal(networkOf('203.0.115.7'), '203.0.115.7');
	});

	it('knows Cloudflare', () => {
		for (const address of [EDGE, '104.16.0.1', '2606:4700::1']) assert.equal(isCloudflareAddress(address), true, address);
		for (const address of [VISITOR, PROXY, '2001:4860::1', 'unknown', '']) assert.equal(isCloudflareAddress(address), false, address);
	});
});

describe('the limiter', () => {
	it('lets go after the window, and being turned away doesn\'t make it longer', () => {
		let t = 0;
		const limiter = createRateLimiter({ windowMs: 1000, max: 2, now: () => t });
		assert.equal(limiter.allow('a'), true);
		t = 400;
		assert.equal(limiter.allow('a'), true);
		for (t = 500; t < 1000; t += 100) assert.deepEqual(limiter.take('a'), { ok: false, retryAfterMs: 1000 - t });
		t = 1000;
		assert.equal(limiter.allow('a'), true);
		assert.equal(limiter.allow('a'), false);
	});

	it('counts against all the keys or none, and can give one back', () => {
		const limiter = createRateLimiter({ windowMs: 1000, max: 1 });
		limiter.take('full');
		assert.equal(limiter.allow(['full', 'other']), false);
		const attempt = limiter.take('other');
		assert.equal(attempt.ok, true);
		assert.equal(limiter.allow('other'), false);
		attempt.undo();
		assert.equal(limiter.allow('other'), true);
	});

	it('never holds more keys than it should, and drops ones that are over', () => {
		let t = 0;
		const limiter = createRateLimiter({ windowMs: 1000, max: 1, maxKeys: 100, now: () => t });
		for (let i = 0; i < 1000; i += 1) limiter.allow(`made up ${i}`);
		assert.equal(limiter.size, 100);
		t = 5000;
		limiter.allow('later');
		assert.equal(limiter.size, 1);
	});
});
