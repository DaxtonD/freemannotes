'use strict';

// A request to check two devices is pushed only to the person's devices that can answer it: the ones
// holding their keys, never the one asking (encrypted-workspaces-plan.md, decision 51). A phone that
// has never opened an encrypted workspace shouldn't buzz with something it can't do.

const test = require('node:test');
const assert = require('node:assert/strict');

const { answeringAppDeviceIds } = require('../server/e2eePairing.js');
const { sendPushToUser } = require('../server/pushService.js');

function devicesPrisma(rows) {
	return {
		e2eeDevice: {
			findMany: async ({ where }) => rows.filter((row) => row.userId === where.userId && (where.revokedAt !== null || row.revokedAt === null)),
		},
	};
}

test('only devices holding the keys can answer, never the one asking or a removed one', async () => {
	const prisma = devicesPrisma([
		{ userId: 'u1', appDeviceId: 'fp-android-chrome-412x915-aaa', revokedAt: null },
		{ userId: 'u1', appDeviceId: 'fp-windows-chrome-1920x1080-bbb', revokedAt: null },
		{ userId: 'u1', appDeviceId: 'fp-ios-safari-390x844-ccc', revokedAt: new Date() },
		{ userId: 'u1', appDeviceId: '', revokedAt: null },
		{ userId: 'u2', appDeviceId: 'fp-android-chrome-412x915-ddd', revokedAt: null },
	]);
	assert.deepEqual(await answeringAppDeviceIds(prisma, 'u1', 'fp-windows-chrome-1920x1080-bbb'), ['fp-android-chrome-412x915-aaa']);
	assert.deepEqual(await answeringAppDeviceIds(prisma, 'u3', 'x'), []);
});

test('a push for no devices sends to nobody, not everybody', async () => {
	let asked = false;
	const prisma = { pushSubscription: { findMany: async () => { asked = true; return []; } } };
	const result = await sendPushToUser(prisma, 'u1', { type: 'e2ee-pairing', title: 't', body: 'b' }, { onlyDeviceIds: [] });
	assert.deepEqual(result, { sent: 0, failed: 0 });
	assert.equal(asked, false);
});

test('a push for some devices asks only for their subscriptions', async () => {
	let where = null;
	const prisma = { pushSubscription: { findMany: async (query) => { where = query.where; return []; } } };
	await sendPushToUser(prisma, 'u1', { type: 'e2ee-pairing', title: 't', body: 'b' }, { onlyDeviceIds: ['phone-1'], excludeDeviceId: 'laptop-1' });
	assert.deepEqual(where, { userId: 'u1', enabled: true, deviceId: { in: ['phone-1'] }, NOT: { deviceId: 'laptop-1' } });
});
