'use strict';

// When the fingerprint lock locks (src/core/appLock.ts). The rules decide whether someone who picks
// up the phone sees notes, so each edge is pinned: on or off, a passkey or none, a fresh password
// sign-in, and how long away counts as away.
//
// Run individually:  node --test tests/app-lock-rules.test.js

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const lock = require('../src/core/appLock.ts');

const passkey = { id: 'p1', credentialId: 'AQIDBAUGBwgJCgsMDQ4PEA', transports: ['internal'], prfEnabled: true, label: 'Phone', createdAt: '' };
const on = (after = 'open') => ({ enabled: true, after, passkeys: [passkey] });
const SECOND = 1000;
const MINUTE = 60 * SECOND;

describe('fingerprint lock rules', () => {
	it('locks on a cold start only when it is on, has a passkey, and you did not just sign in', () => {
		assert.equal(lock.shouldLockOnStart(on(), false), true);
		assert.equal(lock.shouldLockOnStart(on(), true), false);
		assert.equal(lock.shouldLockOnStart({ ...on(), enabled: false }, false), false);
		// On with no passkey would be a lock with nothing to open it: treated as off.
		assert.equal(lock.shouldLockOnStart({ ...on(), passkeys: [] }, false), false);
		assert.equal(lock.shouldLockOnStart(lock.APP_LOCK_OFF, false), false);
	});

	// Both clocks agreeing: the ordinary case. `mono` starts somewhere else, as performance.now does.
	const at = (ms) => ({ wall: 1_800_000_000_000 + ms, mono: 5_000 + ms });

	it('"every time it opens" lets you glance away, but not leave', () => {
		const away = 10 * MINUTE;
		assert.equal(lock.OPEN_GRACE_MS, 30 * SECOND);
		assert.equal(lock.shouldLockOnReturn(on('open'), at(away), at(away + 10 * SECOND)), false);
		assert.equal(lock.shouldLockOnReturn(on('open'), at(away), at(away + 30 * SECOND)), false);
		assert.equal(lock.shouldLockOnReturn(on('open'), at(away), at(away + 31 * SECOND)), true);
	});

	it('"after 5 minutes" and "after an hour" mean what they say', () => {
		const away = at(0);
		assert.equal(lock.shouldLockOnReturn(on('5m'), away, at(4 * MINUTE)), false);
		assert.equal(lock.shouldLockOnReturn(on('5m'), away, at(5 * MINUTE + 1)), true);
		assert.equal(lock.shouldLockOnReturn(on('1h'), away, at(59 * MINUTE)), false);
		assert.equal(lock.shouldLockOnReturn(on('1h'), away, at(60 * MINUTE + 1)), true);
	});

	it('never locks on return when it is off, has no passkey, or the page was never hidden', () => {
		assert.equal(lock.shouldLockOnReturn({ ...on(), enabled: false }, at(0), at(99 * MINUTE)), false);
		assert.equal(lock.shouldLockOnReturn({ ...on(), passkeys: [] }, at(0), at(99 * MINUTE)), false);
		assert.equal(lock.shouldLockOnReturn(on(), null, at(99 * MINUTE)), false);
	});

	// Somebody picks up the phone two hours later and sets its clock back before opening Freeman.
	it('setting the clock back doesn\'t make a long time away look short', () => {
		const hidden = at(0);
		const twoHoursOnThePageClock = hidden.mono + 2 * 60 * MINUTE;
		for (const after of ['open', '5m', '1h']) {
			// Back to before it was hidden: only a changed clock does that.
			assert.equal(lock.shouldLockOnReturn(on(after), hidden, { wall: hidden.wall - MINUTE, mono: twoHoursOnThePageClock }), true, after);
			assert.equal(lock.shouldLockOnReturn(on(after), hidden, { wall: hidden.wall - 1, mono: hidden.mono + SECOND }), true, `${after}, by a hair`);
			// Back to a minute after it was hidden: the page's own clock still says two hours.
			assert.equal(lock.shouldLockOnReturn(on(after), hidden, { wall: hidden.wall + MINUTE, mono: twoHoursOnThePageClock }), true, `${after}, a minute after`);
		}
	});

	it('a phone that slept, its page clock stopped, still counts the time by the wall clock', () => {
		const hidden = at(0);
		assert.equal(lock.shouldLockOnReturn(on('1h'), hidden, { wall: hidden.wall + 2 * 60 * MINUTE, mono: hidden.mono + 10 * SECOND }), true);
		assert.equal(lock.shouldLockOnReturn(on('1h'), hidden, { wall: hidden.wall + 30 * MINUTE, mono: hidden.mono + 10 * SECOND }), false);
	});

	it('marks now by both clocks', () => {
		const before = Date.now();
		const mark = lock.markNow();
		assert.ok(mark.wall >= before && mark.wall <= Date.now());
		// The page's own clock, not the wall clock again under another name.
		assert.ok(Math.abs(mark.mono - performance.now()) < 1000);
		assert.ok(lock.markNow().mono >= mark.mono);
	});

	it('remembers a fresh password sign-in for this page only', () => {
		assert.equal(lock.isFreshSignIn(), false);
		lock.markFreshSignIn();
		assert.equal(lock.isFreshSignIn(), true);
	});

	it('encodes passkey ids as base64url both ways, including the awkward bytes', () => {
		const bytes = new Uint8Array([0, 1, 62, 63, 250, 251, 252, 253, 254, 255]);
		const text = lock.toBase64Url(bytes);
		assert.doesNotMatch(text, /[+/=]/);
		assert.deepEqual([...lock.fromBase64Url(text)], [...bytes]);
		for (let length = 0; length < 8; length++) {
			const some = new Uint8Array(length).map((_, i) => (i * 37) % 256);
			assert.deepEqual([...lock.fromBase64Url(lock.toBase64Url(some))], [...some]);
		}
	});

	it('names the device from what the browser says it is', () => {
		assert.equal(lock.guessDeviceKind('Mozilla/5.0 (Linux; Android 15; Pixel 8)'), 'android');
		assert.equal(lock.guessDeviceKind('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'), 'iphone');
		assert.equal(lock.guessDeviceKind('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'), 'windows');
		assert.equal(lock.guessDeviceKind('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)'), 'mac');
		assert.equal(lock.guessDeviceKind('curl/8'), 'other');
	});

	it("knows this device's passkey only while it is still one of the person's", () => {
		assert.equal(lock.thisDevicePasskey(on(), passkey.credentialId), passkey);
		// Removed from the list (here or on another device): this device is back to unknown.
		assert.equal(lock.thisDevicePasskey({ ...on(), passkeys: [] }, passkey.credentialId), null);
		assert.equal(lock.thisDevicePasskey(on(), 'somebody-elses'), null);
		assert.equal(lock.thisDevicePasskey(on(), null), null);
		assert.equal(lock.thisDevicePasskey(on(), ''), null);
	});

	it('asks for the fingerprint straight away only on a device that has unlocked with it before', () => {
		assert.equal(lock.shouldAskStraightAway(on(), passkey.credentialId), true);
		// Never unlocked here: the browser would open its "no passkeys here" window on every open.
		assert.equal(lock.shouldAskStraightAway(on(), null), false);
		assert.equal(lock.shouldAskStraightAway(on(), 'gone'), false);
		assert.equal(lock.shouldAskStraightAway({ ...on(), enabled: false }, passkey.credentialId), false);
	});
});
