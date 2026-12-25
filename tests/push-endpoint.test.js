'use strict';

// A push subscription is an address the server will send requests to. Browsers only ever get one
// from their push service, so that's all the server accepts, or sends to.

const test = require('node:test');
const assert = require('node:assert/strict');
const { isKnownPushService, readPushAddress } = require('../server/pushChannel');

test('the push services browsers really use are accepted', () => {
	for (const endpoint of [
		'https://fcm.googleapis.com/fcm/send/abc',
		'https://android.googleapis.com/gcm/send/abc',
		'https://updates.push.services.mozilla.com/wpush/v2/x',
		'https://web.push.apple.com/QH8',
		'https://wns2-par02p.notify.windows.com/w/?token=x',
	]) {
		assert.equal(isKnownPushService(endpoint), true, endpoint);
	}
});

test('anything else is refused, however it is dressed up', () => {
	for (const endpoint of [
		'https://192.168.1.1/admin', 'https://router.local/', 'http://localhost/x', 'http://127.0.0.1/x',
		'http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.example/x', 'https://evilfcm.googleapis.com.example/x',
		'https://user:pw@fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'not a url', '',
	]) {
		assert.equal(isKnownPushService(endpoint), false, endpoint);
	}
});

test('a refused address says why, with a code the app can show', () => {
	const result = readPushAddress('WEB', { endpoint: 'https://192.168.1.1/admin', p256dh: 'p', auth: 'a' });
	assert.equal(result.code, 'UNKNOWN_PUSH_SERVICE');
	assert.match(result.error, /push service/);
	assert.ok(readPushAddress('WEB', { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', p256dh: 'p', auth: 'a' }).data);
});
