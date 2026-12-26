'use strict';

// The check between two devices (src/core/crypto/ceremony.ts and sas.ts). The server relays
// every message, so these tests play the server: an honest one, one that swaps keys (a man in the
// middle), one that changes a message in transit, one that tells each side a different story.
// The pictures and the confirmation MACs between them must catch every one of those, and nothing
// secret may move before both people have confirmed.
//
// Run individually:  node --test tests/crypto-ceremony.test.js

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { JoinerCeremony, KeyHolderCeremony } = require('../src/core/crypto/ceremony.ts');
const sas = require('../src/core/crypto/sas.ts');
const { fromHex, randomBytes, toHex, utf8 } = require('../src/core/crypto/bytes.ts');
const { CeremonyError, CryptoFormatError, DecryptionError } = require('../src/core/crypto/errors.ts');

const SESSION = { sessionId: 'session-1', purpose: 'person', keyHolderUserId: 'user-alice', joinerUserId: 'user-bob' };

const ceremonyError = (code) => (error) => error instanceof CeremonyError && error.code === code;

/** An honest relay up to the point where both screens show pictures. */
async function runToPictures({ holderSession = SESSION, joinerSession = SESSION, changeEncapsulation } = {}) {
	const { ceremony: joiner, message: commit } = await JoinerCeremony.start(joinerSession);
	const { ceremony: holder, message: key } = await KeyHolderCeremony.start(holderSession, commit);
	const reveal = await joiner.receiveKey(key);
	const { message: encapsulation, pictures: holderPictures } = await holder.receiveReveal(reveal);
	const delivered = changeEncapsulation ? changeEncapsulation(encapsulation) : encapsulation;
	const { pictures: joinerPictures } = await joiner.receiveEncapsulation(delivered);
	return { joiner, holder, holderPictures, joinerPictures };
}

async function confirmBoth(holder, joiner) {
	const fromHolder = await holder.confirm();
	const fromJoiner = await joiner.confirm();
	await joiner.receiveConfirmation(fromHolder);
	await holder.receiveConfirmation(fromJoiner);
}

describe('device check ceremony', () => {
	it('shows both people the same seven pictures, then moves the key', async () => {
		const { holder, joiner, holderPictures, joinerPictures } = await runToPictures();
		assert.equal(holderPictures.length, 7);
		assert.ok(holderPictures.every((p) => Number.isInteger(p) && p >= 0 && p < 64));
		assert.deepEqual(joinerPictures, holderPictures);

		await confirmBoth(holder, joiner);
		assert.equal(holder.bothConfirmed && joiner.bothConfirmed, true);

		const workspaceKey = randomBytes(32);
		const sealed = await holder.seal('workspace-key', workspaceKey);
		assert.equal(toHex(await joiner.open('workspace-key', sealed)), toHex(workspaceKey));
		// The joiner answers with its long-term keys (for a person check, its identity).
		const identity = randomBytes(32);
		assert.equal(toHex(await holder.open('identity', await joiner.seal('identity', identity))), toHex(identity));
		// A second message in the same direction still opens (counter IVs stay in step).
		const second = await holder.seal('identity-signature', utf8('sig'));
		assert.equal(new TextDecoder().decode(await joiner.open('identity-signature', second)), 'sig');
	});

	it('refuses to send anything secret before BOTH people confirmed', async () => {
		const early = await runToPictures();
		await assert.rejects(early.holder.seal('workspace-key', randomBytes(32)), ceremonyError('not-confirmed'));
		// Failing closed: that attempt ended the ceremony, so it can't limp on.
		await assert.rejects(early.holder.confirm(), ceremonyError('out-of-order'));

		const oneSided = await runToPictures();
		await oneSided.holder.confirm();
		await assert.rejects(oneSided.holder.seal('workspace-key', randomBytes(32)), ceremonyError('not-confirmed'));
	});

	it('catches a man in the middle: the two people see different pictures', async () => {
		// The server plays key holder to Bob and joiner to Alice, with its own keys on each side.
		const { ceremony: bob, message: bobCommit } = await JoinerCeremony.start(SESSION);
		const { ceremony: fakeHolder, message: fakeKey } = await KeyHolderCeremony.start(SESSION, bobCommit);
		const { ceremony: fakeJoiner, message: fakeCommit } = await JoinerCeremony.start(SESSION);
		const { ceremony: alice, message: aliceKey } = await KeyHolderCeremony.start(SESSION, fakeCommit);

		const { message: toFakeJoiner, pictures: alicePictures } = await alice.receiveReveal(await fakeJoiner.receiveKey(aliceKey));
		await fakeJoiner.receiveEncapsulation(toFakeJoiner);
		const { message: toBob } = await fakeHolder.receiveReveal(await bob.receiveKey(fakeKey));
		const { pictures: bobPictures } = await bob.receiveEncapsulation(toBob);

		// Equal with probability 2^-42. This is the whole defence, and why the people compare.
		assert.notDeepEqual(bobPictures, alicePictures);
		// And Alice's confirmation, relayed as is, doesn't check out on Bob's device.
		await assert.rejects(bob.receiveConfirmation(await alice.confirm()), ceremonyError('confirmation-mismatch'));
	});

	it('catches a changed ML-KEM ciphertext at the confirmation step', async () => {
		// The pictures don't depend on the ciphertext (that's what stops a server trying trillions of
		// them until the pictures match), so they agree; the MACs, which do, don't.
		const { holder, joiner, holderPictures, joinerPictures } = await runToPictures({
			changeEncapsulation: (message) => {
				const mlkemCiphertext = new Uint8Array(message.mlkemCiphertext);
				mlkemCiphertext[100] ^= 1;
				return { mlkemCiphertext };
			},
		});
		assert.deepEqual(joinerPictures, holderPictures);
		const fromHolder = await holder.confirm();
		const fromJoiner = await joiner.confirm();
		await assert.rejects(joiner.receiveConfirmation(fromHolder), ceremonyError('confirmation-mismatch'));
		await assert.rejects(holder.receiveConfirmation(fromJoiner), ceremonyError('confirmation-mismatch'));
	});

	it('catches the server telling each side a different story about the session', async () => {
		await assert.rejects(
			runToPictures({ joinerSession: { ...SESSION, joinerUserId: 'user-mallory' } }),
			ceremonyError('commitment-mismatch'),
		);
		await assert.rejects(runToPictures({ joinerSession: { ...SESSION, purpose: 'own-device' } }), ceremonyError('commitment-mismatch'));
	});

	it('catches keys revealed that weren\'t the ones committed to', async () => {
		const { ceremony: joiner, message: commit } = await JoinerCeremony.start(SESSION);
		const { ceremony: holder, message: key } = await KeyHolderCeremony.start(SESSION, commit);
		const reveal = await joiner.receiveKey(key);
		const { ceremony: other } = await JoinerCeremony.start(SESSION);
		const otherReveal = await other.receiveKey(key);
		await assert.rejects(holder.receiveReveal({ x25519: otherReveal.x25519, mlkem: reveal.mlkem }), ceremonyError('commitment-mismatch'));
	});

	it('refuses replayed, reordered or relabelled messages after the check', async () => {
		const { holder, joiner } = await runToPictures();
		await confirmBoth(holder, joiner);
		const first = await holder.seal('workspace-key', randomBytes(32));
		await holder.seal('workspace-key', randomBytes(32));
		await joiner.open('workspace-key', first);
		await assert.rejects(joiner.open('workspace-key', first), DecryptionError);

		const relabel = await runToPictures();
		await confirmBoth(relabel.holder, relabel.joiner);
		const sealed = await relabel.holder.seal('workspace-key', randomBytes(32));
		await assert.rejects(relabel.joiner.open('identity', sealed), DecryptionError);
	});

	it('refuses steps out of order and messages of the wrong size', async () => {
		const { ceremony: joiner, message: commit } = await JoinerCeremony.start(SESSION);
		await assert.rejects(joiner.receiveEncapsulation({ mlkemCiphertext: new Uint8Array(1088) }), ceremonyError('out-of-order'));

		const { ceremony: holder } = await KeyHolderCeremony.start(SESSION, commit);
		await assert.rejects(holder.confirm(), ceremonyError('out-of-order'));

		const fresh = await JoinerCeremony.start(SESSION);
		await assert.rejects(fresh.ceremony.receiveKey({ x25519: new Uint8Array(31) }), CryptoFormatError);
		await assert.rejects(KeyHolderCeremony.start(SESSION, { commitment: new Uint8Array(31) }), CryptoFormatError);
		await assert.rejects(JoinerCeremony.start({ ...SESSION, sessionId: '' }), CryptoFormatError);
	});
});

describe('pictures and forced choice', () => {
	it('reads seven 6-bit pictures from the first 42 bits', () => {
		assert.deepEqual(sas.sasPicturesFromBytes(fromHex('0420c41461c0')), [1, 2, 3, 4, 5, 6, 7]);
		assert.deepEqual(sas.sasPicturesFromBytes(fromHex('ffffffffffff')), [63, 63, 63, 63, 63, 63, 63]);
		assert.deepEqual(sas.sasPicturesFromBytes(new Uint8Array(6)), [0, 0, 0, 0, 0, 0, 0]);
		assert.throws(() => sas.sasPicturesFromBytes(new Uint8Array(5)), CryptoFormatError);
	});

	it('builds rounds of four different pictures with the right one among them', () => {
		const pictures = [1, 2, 3, 4, 5, 6, 63];
		const rounds = sas.buildForcedChoiceRounds(pictures);
		assert.equal(rounds.length, 7);
		rounds.forEach((round, i) => {
			assert.equal(round.correct, pictures[i]);
			assert.equal(round.options.length, 4);
			assert.equal(new Set(round.options).size, 4);
			assert.ok(round.options.includes(round.correct));
			assert.ok(round.options.every((p) => p >= 0 && p < 64));
			assert.equal(sas.isCorrectAnswer(round, round.correct), true);
			for (const decoy of round.options.filter((p) => p !== round.correct)) assert.equal(sas.isCorrectAnswer(round, decoy), false);
			assert.equal(sas.isCorrectAnswer(round, 'none'), false);
		});
		assert.throws(() => sas.buildForcedChoiceRounds([64]), RangeError);
	});

	it('skips a repeated decoy rather than showing the same picture twice', () => {
		// Scripted "random": decoy 5 comes up twice, then 6 and 7; the shuffle then keeps order.
		const script = [5, 5, 6, 7, 3, 2, 1];
		const round = sas.buildForcedChoiceRounds([9], (max) => Math.min(script.shift(), max - 1))[0];
		assert.deepEqual([...round.options].sort((a, b) => a - b), [5, 6, 7, 9]);
	});

	it('puts the right picture in each of the four places about equally often', () => {
		const counts = [0, 0, 0, 0];
		for (let i = 0; i < 2000; i++) {
			const [round] = sas.buildForcedChoiceRounds([17]);
			counts[round.options.indexOf(17)]++;
		}
		// Expected 500 each; these bounds are nearly 8 standard deviations wide.
		for (const count of counts) assert.ok(count > 350 && count < 650, `counts ${counts}`);
	});

	it('draws uniform integers in range', () => {
		const seen = new Set();
		for (let i = 0; i < 300; i++) {
			const value = sas.secureRandomInt(3);
			assert.ok(value >= 0 && value < 3);
			seen.add(value);
		}
		assert.equal(seen.size, 3);
		assert.throws(() => sas.secureRandomInt(0), RangeError);
	});
});
