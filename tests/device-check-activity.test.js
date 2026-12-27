'use strict';

// The inbox's record of checks between your own devices (server/deviceCheckActivity.js): one line
// per ending worth keeping, for you only, already read, opening nothing.

const test = require('node:test');
const assert = require('node:assert/strict');
const { recordDeviceCheckEnding, NO_WORKSPACE } = require('../server/deviceCheckActivity.js');

function recordingPrisma() {
	const made = { activity: [], targets: [], reads: [] };
	const tx = {
		activity: { create: async ({ data }) => { made.activity.push(data); return { id: `activity-${made.activity.length}` }; } },
		activityTarget: { createMany: async ({ data }) => { made.targets.push(...data); return { count: data.length }; } },
		activityRead: { createMany: async ({ data }) => { made.reads.push(...data); return { count: data.length }; } },
	};
	return { made, prisma: { $transaction: async (work) => work(tx) } };
}

test('a device set up and a Not me each leave one line, for you, already read', async () => {
	const { made, prisma } = recordingPrisma();
	const id = await recordDeviceCheckEnding(prisma, { userId: 'u1', sessionId: 's1', label: 'Windows · Chrome', outcome: 'set-up' });
	assert.equal(id, 'activity-1');
	await recordDeviceCheckEnding(prisma, { userId: 'u1', sessionId: 's2', label: '', outcome: 'not-me' });

	assert.deepEqual(made.activity.map((row) => row.kind), ['e2ee_device_added', 'e2ee_device_refused']);
	const [first] = made.activity;
	assert.equal(first.actorId, 'u1');
	assert.equal(first.sourceWorkspaceId, NO_WORKSPACE);
	assert.equal(first.subjectType, 'device');
	assert.equal(first.subjectId, 's1');
	assert.deepEqual(first.deepLink, { kind: 'none' }, 'it opens nothing');
	assert.deepEqual(first.snapshot, { deviceLabel: 'Windows · Chrome' });
	assert.deepEqual(made.targets.map((row) => [row.userId, row.visible]), [['u1', true], ['u1', true]]);
	assert.deepEqual(made.reads.map((row) => row.userId), ['u1', 'u1'], 'you did it, so it is not news');
});

test('anything else is not recorded', async () => {
	const { made, prisma } = recordingPrisma();
	assert.equal(await recordDeviceCheckEnding(prisma, { userId: 'u1', sessionId: 's1', label: 'x', outcome: 'cancelled' }), null);
	assert.equal(made.activity.length, 0);
});
