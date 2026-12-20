'use strict';

// Push to iPhones through standard Web Push, with the same VAPID keys as everything else.
//
// Runs the real push service with the web-push library's send swapped out, so nothing leaves the
// machine.

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const webpush = require('web-push');

const keys = webpush.generateVAPIDKeys();
Object.assign(process.env, {
	VAPID_PUBLIC_KEY: keys.publicKey,
	VAPID_PRIVATE_KEY: keys.privateKey,
	VAPID_SUBJECT: 'mailto:test@example.com',
	FCM_PROJECT_ID: '', FCM_CLIENT_EMAIL: '', FCM_PRIVATE_KEY: '',
	SMTP_HOST: '', IOS_NOTIFICATION_MODE: 'auto', WEB_NOTIFICATION_MODE: 'auto', ANDROID_NOTIFICATION_MODE: 'auto',
});
const sent = [];
webpush.sendNotification = async (sub) => { sent.push(sub); };

const { getNotificationPolicy, sendPushToUser } = require('../server/pushService.js');
const { canPushTo, getPushChannel, isPushConfigured, readPushAddress } = require('../server/pushChannel.js');

const APPLE = 'https://web.push.apple.com/abc';
const iphone = { id: 's1', userId: 'u1', deviceId: 'd1', platform: 'IOS', endpoint: APPLE, p256dh: 'p', auth: 'a', fcmToken: null };
const prismaWith = (subs) => ({
	pushSubscription: { findMany: async () => subs, delete: async () => {} },
	pushNotificationLog: { create: async () => {} },
});

beforeEach(() => { sent.length = 0; });

describe('an iPhone with the app on its home screen', () => {
	it('is sent to through Web Push', async () => {
		const result = await sendPushToUser(prismaWith([iphone]), 'u1', { type: 'test', title: 'Hi', body: 'There' });
		assert.deepEqual(result, { sent: 1, failed: 0 });
		assert.equal(sent[0].endpoint, APPLE);
		assert.deepEqual(sent[0].keys, { p256dh: 'p', auth: 'a' });
	});

	it('is offered push by a server that only has VAPID keys', () => {
		const policy = getNotificationPolicy('IOS');
		assert.equal(policy.effectiveMode, 'push');
		assert.equal(policy.canRegisterPush, true);
	});

	it('can register with a web endpoint and no Firebase token', () => {
		const result = readPushAddress('IOS', { endpoint: APPLE, p256dh: 'p', auth: 'a' }, () => true);
		assert.deepEqual(result.data, { endpoint: APPLE, p256dh: 'p', auth: 'a', fcmToken: null });
	});
});

describe('choosing the road', () => {
	it('goes by the address, not the platform', () => {
		assert.equal(getPushChannel(iphone), 'web');
		assert.equal(getPushChannel({ platform: 'IOS', fcmToken: 't' }), 'fcm');
		assert.equal(getPushChannel({ platform: 'WEB' }), null);
	});

	it('needs the setup that address uses', () => {
		const onlyVapid = { vapidReady: true, fcmReady: false };
		const onlyFcm = { vapidReady: false, fcmReady: true };
		assert.equal(canPushTo(iphone, onlyVapid), true);
		assert.equal(canPushTo(iphone, onlyFcm), false);
		assert.equal(canPushTo({ fcmToken: 't' }, onlyVapid), false);
		assert.equal(isPushConfigured('IOS', onlyFcm), true);
		assert.equal(isPushConfigured('ANDROID', onlyFcm), false);
	});

	it('still takes a Firebase token from a native build, and still refuses a bad endpoint', () => {
		assert.deepEqual(readPushAddress('IOS', { fcmToken: 't' }, () => true).data, { fcmToken: 't', endpoint: null, p256dh: null, auth: null });
		assert.ok(readPushAddress('IOS', {}, () => true).error);
		assert.ok(readPushAddress('WEB', { endpoint: 'http://10.0.0.1/' }, () => false).error);
	});
});
