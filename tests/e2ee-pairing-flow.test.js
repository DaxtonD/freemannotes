'use strict';

// A whole check between two of your devices, as the screens will drive it
// (src/core/e2ee/pairingFlow.ts): the real ceremony, the real client calls and the real routes on
// the stand-in database. The phone made an encrypted workspace; the laptop asks, the phone answers
// and does the seven forced-choice rounds, the laptop shows the seven and confirms, and the laptop
// ends up holding the very workspace key the phone made. Then the ways it must stop short: a
// picture that doesn't match, a device that cancels, and a dropped connection, which must NOT
// stop it.
//
// Run individually:  node --test tests/e2ee-pairing-flow.test.js

require('ts-node/register/transpile-only');

const { installRouterBridge } = require('./helpers/e2eeRouterBridge');
const bridge = installRouterBridge();

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const serverKeys = require('../server/e2eeKeys');
const keys = require('../src/core/e2ee/workspaceKeys.ts');
const { createMemoryKeyStore } = require('../src/core/e2ee/keyStore.ts');
const { equalBytes, toHex } = require('../src/core/crypto/bytes.ts');
const { listPairingRequests, createBecomeDeviceApi } = require('../src/core/e2ee/pairingApi.ts');
const { JoinerFlow, HolderFlow } = require('../src/core/e2ee/pairingFlow.ts');

/** The phone made an encrypted workspace (phase 3); the server keeps what it always keeps. */
async function phoneWithWorkspace() {
	const userId = randomUUID();
	const workspaceId = randomUUID();
	const phoneStore = createMemoryKeyStore();
	const payload = await keys.prepareEncryptedWorkspace({
		store: phoneStore,
		userId,
		workspaceId,
		appDeviceId: 'phone',
		phraseWords: ['anchor', 'velvet', 'orbit', 'harvest', 'pigeon', 'timber'],
	});
	const parsed = serverKeys.parseCreatePayload(JSON.parse(JSON.stringify(payload)));
	const { deviceKeyId } = await serverKeys.writeWorkspaceKeys(bridge.db, { mayCreateIdentity: async () => true, userId, workspaceId, payload: parsed });
	await keys.confirmSetup(phoneStore, userId);
	bridge.addEncryptedWorkspace(workspaceId, userId);
	bridge.signedIn = userId;
	return { userId, workspaceId, phoneStore, phoneKeyId: deviceKeyId };
}

/** Both flows, no timers: the test wakes each device when the other has sent something. */
async function startCheck(world) {
	const laptopStore = createMemoryKeyStore();
	const laptop = new JoinerFlow({
		userId: world.userId,
		appDeviceId: 'laptop',
		label: 'Chrome on Windows',
		store: laptopStore,
		becomeApi: createBecomeDeviceApi(),
		workspaceIds: () => [world.workspaceId],
		pollMs: 0,
	});
	await laptop.start();
	assert.equal(laptop.getSnapshot().state.stage, 'waiting');

	const [request] = await listPairingRequests();
	assert.equal(request.label, 'Chrome on Windows');
	const phone = new HolderFlow({ userId: world.userId, deviceKeyId: world.phoneKeyId, store: world.phoneStore, pollMs: 0 });
	await phone.start(request.sessionId);
	assert.equal(phone.getSnapshot().state.stage, 'waiting');

	await laptop.wake(); // the phone's key in, the laptop's reveal out
	await phone.wake(); // the reveal in: the phone has pictures and sends its encapsulation
	await laptop.wake(); // the encapsulation in: the laptop has pictures
	return { laptop, phone, laptopStore };
}

/** The phone's person picks, for each round, the picture the laptop shows at that number. */
async function answerEveryRound(phone, laptopPictures) {
	for (let round = 0; round < 7; round += 1) {
		const state = phone.getSnapshot().state;
		assert.equal(state.stage, 'choosing');
		assert.equal(state.round, round);
		assert.equal(state.options.length, 4);
		assert.ok(state.options.includes(laptopPictures[round]), `round ${round} offers the laptop's picture`);
		await phone.answer(laptopPictures[round]);
	}
}

beforeEach(() => bridge.reset());

describe('checking two of your devices, start to finish', () => {
	it('gets the laptop the workspace key the phone made', async () => {
		const world = await phoneWithWorkspace();
		const { laptop, phone, laptopStore } = await startCheck(world);

		const seen = laptop.getSnapshot().state;
		assert.equal(seen.stage, 'pictures');
		assert.equal(seen.pictures.length, 7);
		assert.equal(seen.confirmed, false);

		await answerEveryRound(phone, seen.pictures);
		assert.equal(phone.getSnapshot().state.stage, 'sending');
		// Nothing has moved yet: the laptop hasn't confirmed.
		assert.equal(await laptopStore.getPerson(world.userId), null);

		await laptop.confirm();
		await phone.wake(); // the laptop's confirmation in: the phone seals and sends the hand-over
		await laptop.wake(); // the phone's confirmation and the hand-over in: the laptop becomes a device
		const done = laptop.getSnapshot().state;
		assert.equal(done.stage, 'done', JSON.stringify(done));
		assert.deepEqual(done.opened, [world.workspaceId]);
		assert.deepEqual(done.failed, []);

		await phone.wake();
		assert.equal(phone.getSnapshot().state.stage, 'done');

		const onPhone = await keys.openWorkspaceKey(world.phoneStore, world.userId, world.workspaceId);
		const onLaptop = await keys.openWorkspaceKey(laptopStore, world.userId, world.workspaceId);
		assert.ok(equalBytes(onPhone, onLaptop), 'the same workspace key on both devices');
		const laptopPerson = await laptopStore.getPerson(world.userId);
		assert.equal(toHex(laptopPerson.device.keyId), done.deviceKeyId);
		assert.notEqual(done.deviceKeyId, world.phoneKeyId, 'a device of its own, not a copy of the phone');
	});

	it('stops at the first picture that does not match, and hands over nothing', async () => {
		const world = await phoneWithWorkspace();
		const { laptop, phone, laptopStore } = await startCheck(world);
		const pictures = laptop.getSnapshot().state.pictures;
		await phone.answer(pictures[0]);
		await phone.answer(pictures[1]);
		const wrong = phone.getSnapshot().state.options.find((option) => option !== pictures[2]);
		await phone.answer(wrong);
		assert.deepEqual(phone.getSnapshot().state, { stage: 'ended', reason: 'mismatch' });

		await laptop.confirm();
		await laptop.wake();
		assert.deepEqual(laptop.getSnapshot().state, { stage: 'ended', reason: 'mismatch' }, 'the laptop hears it was a picture');
		assert.equal(await laptopStore.getPerson(world.userId), null);
	});

	it('tells the asking device when the other said Not me', async () => {
		const world = await phoneWithWorkspace();
		const laptop = new JoinerFlow({
			userId: world.userId,
			appDeviceId: 'laptop',
			label: 'Laptop',
			store: createMemoryKeyStore(),
			becomeApi: createBecomeDeviceApi(),
			workspaceIds: () => [world.workspaceId],
			pollMs: 0,
		});
		await laptop.start();
		const [request] = await listPairingRequests();
		await require('../src/core/e2ee/pairingApi.ts').abortPairing(request.sessionId, undefined, 'not-me');
		await laptop.wake();
		assert.deepEqual(laptop.getSnapshot().state, { stage: 'ended', reason: 'not-me' });
	});

	it('takes "none of these" as a mismatch', async () => {
		const world = await phoneWithWorkspace();
		const { phone } = await startCheck(world);
		await phone.answer('none');
		assert.deepEqual(phone.getSnapshot().state, { stage: 'ended', reason: 'mismatch' });
	});

	it('lets either device cancel, and the other hears of it', async () => {
		const world = await phoneWithWorkspace();
		const { laptop, phone } = await startCheck(world);
		await laptop.cancel();
		assert.deepEqual(laptop.getSnapshot().state, { stage: 'ended', reason: 'cancelled' });
		await phone.wake();
		assert.deepEqual(phone.getSnapshot().state, { stage: 'ended', reason: 'ended-elsewhere' });
	});

	it('carries on after a dropped connection, sending exactly what it had made', async () => {
		const world = await phoneWithWorkspace();
		const { laptop, phone, laptopStore } = await startCheck(world);
		const pictures = laptop.getSnapshot().state.pictures;
		await answerEveryRound(phone, pictures);

		bridge.serverDown = true;
		await laptop.confirm();
		assert.equal(laptop.getSnapshot().unreachable, true);
		assert.equal(laptop.getSnapshot().state.stage, 'pictures', 'still in the check');
		await laptop.wake(); // still down: nothing lost, nothing ended
		assert.equal(laptop.getSnapshot().state.stage, 'pictures');

		bridge.serverDown = false;
		await laptop.wake(); // the queued confirmation goes out
		assert.equal(laptop.getSnapshot().unreachable, false);
		await phone.wake();

		bridge.serverDown = true;
		await laptop.wake(); // the hand-over can't be read yet
		bridge.serverDown = false;
		await laptop.wake();
		assert.equal(laptop.getSnapshot().state.stage, 'done');
		await phone.wake();
		assert.equal(phone.getSnapshot().state.stage, 'done');
		assert.ok(equalBytes(
			await keys.openWorkspaceKey(world.phoneStore, world.userId, world.workspaceId),
			await keys.openWorkspaceKey(laptopStore, world.userId, world.workspaceId),
		));
	});

	it("tells the phone it was beaten to it when another device answered first", async () => {
		const world = await phoneWithWorkspace();
		const laptop = new JoinerFlow({
			userId: world.userId,
			appDeviceId: 'laptop',
			label: 'Laptop',
			store: createMemoryKeyStore(),
			becomeApi: createBecomeDeviceApi(),
			workspaceIds: () => [world.workspaceId],
			pollMs: 0,
		});
		await laptop.start();
		const [request] = await listPairingRequests();
		const first = new HolderFlow({ userId: world.userId, deviceKeyId: world.phoneKeyId, store: world.phoneStore, pollMs: 0 });
		const second = new HolderFlow({ userId: world.userId, deviceKeyId: world.phoneKeyId, store: world.phoneStore, pollMs: 0 });
		await first.start(request.sessionId);
		await second.start(request.sessionId);
		assert.equal(first.getSnapshot().state.stage, 'waiting');
		assert.deepEqual(second.getSnapshot().state, { stage: 'ended', reason: 'taken' });
	});

	it('sends each message once when woken while it is still sending one', async () => {
		const world = await phoneWithWorkspace();
		const laptop = new JoinerFlow({
			userId: world.userId,
			appDeviceId: 'laptop',
			label: 'Laptop',
			store: createMemoryKeyStore(),
			becomeApi: createBecomeDeviceApi(),
			workspaceIds: () => [world.workspaceId],
			pollMs: 0,
		});
		await laptop.start();
		const [request] = await listPairingRequests();
		const api = require('../src/core/e2ee/pairingApi.ts');
		let phone = null;
		const posted = [];
		// The server's nudge (or the poll) lands while the phone's "key" is still on its way.
		const transport = {
			createPairing: api.createPairing,
			acceptPairing: api.acceptPairing,
			readPairingMessages: api.readPairingMessages,
			abortPairing: api.abortPairing,
			postPairingMessage: async (...args) => {
				posted.push(args[2]);
				if (posted.length === 1) void phone.wake();
				return api.postPairingMessage(...args);
			},
		};
		phone = new HolderFlow({ userId: world.userId, deviceKeyId: world.phoneKeyId, store: world.phoneStore, pollMs: 0, transport });
		await phone.start(request.sessionId);
		await phone.wake();
		assert.deepEqual(posted, ['key'], 'the key went once');
		assert.equal(phone.getSnapshot().state.stage, 'waiting');
		await laptop.wake();
		await phone.wake();
		await laptop.wake();
		assert.equal(laptop.getSnapshot().state.stage, 'pictures', 'and the check carries on');
	});

	it('makes one request when asked twice at once (its own nudge arrives before the answer)', async () => {
		const world = await phoneWithWorkspace();
		const laptop = new JoinerFlow({
			userId: world.userId,
			appDeviceId: 'laptop',
			label: 'Laptop',
			store: createMemoryKeyStore(),
			becomeApi: createBecomeDeviceApi(),
			workspaceIds: () => [world.workspaceId],
			pollMs: 0,
		});
		await Promise.all([laptop.start(), laptop.start()]);
		assert.equal((await listPairingRequests()).length, 1);
		assert.equal(laptop.getSnapshot().state.stage, 'waiting');
	});

	it('leaves no request behind when cancelled while it was still being sent', async () => {
		const world = await phoneWithWorkspace();
		const laptop = new JoinerFlow({
			userId: world.userId,
			appDeviceId: 'laptop',
			label: 'Laptop',
			store: createMemoryKeyStore(),
			becomeApi: createBecomeDeviceApi(),
			workspaceIds: () => [world.workspaceId],
			pollMs: 0,
		});
		const starting = laptop.start();
		await laptop.cancel();
		await starting;
		assert.deepEqual(laptop.getSnapshot().state, { stage: 'ended', reason: 'cancelled' });
		assert.deepEqual(await listPairingRequests(), [], 'nothing waits in the bell');
	});
});
