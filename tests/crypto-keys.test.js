'use strict';

// The encryption core's keys (src/core/crypto/): identity signatures, device keys, the hybrid
// exchange, wrapping and sealing keys, and the recovery passphrase. Each property here is one a
// server could otherwise exploit, so most tests are "this must NOT open": a key in the wrong place,
// a key the server made itself, a row copied to another device, a changed byte.
//
// Run individually:  node --test tests/crypto-keys.test.js

require('ts-node/register/transpile-only');

const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const identityKeys = require('../src/core/crypto/identityKeys.ts');
const deviceKeys = require('../src/core/crypto/deviceKeys.ts');
const { hybridEncapsulate, hybridDecapsulate } = require('../src/core/crypto/hybridKem.ts');
const contentKeys = require('../src/core/crypto/contentKeys.ts');
const recovery = require('../src/core/crypto/recovery.ts');
const { label } = require('../src/core/crypto/algorithms.ts');
const { concatBytes, encodeFields, toHex, utf8 } = require('../src/core/crypto/bytes.ts');
const { CryptoFormatError, DecryptionError, UntrustedKeyError } = require('../src/core/crypto/errors.ts');
const { argon2id } = require('@noble/hashes/argon2.js');

function flip(bytes, index) {
	const copy = new Uint8Array(bytes);
	copy[index] ^= 0x01;
	return copy;
}

// The cheapest settings recovery accepts, so the suite doesn't spend seconds in Argon2id.
const FAST_KDF = { t: 2, m: 19 * 1024, p: 1 };

describe('identity keys', () => {
	let alice;
	let bob;
	before(async () => {
		alice = await identityKeys.generateIdentityKey();
		bob = await identityKeys.generateIdentityKey();
	});

	it('signs for one purpose, and only that purpose verifies', async () => {
		const message = utf8('hello');
		const signature = await identityKeys.signAs(alice, 'sealed-key', message);
		assert.equal(signature.length, identityKeys.SIGNATURE_LENGTH);
		assert.equal(await identityKeys.verifySignature(alice.publicKey, 'sealed-key', message, signature), true);
		assert.equal(await identityKeys.verifySignature(alice.publicKey, 'device-keys', message, signature), false);
		assert.equal(await identityKeys.verifySignature(alice.publicKey, 'sealed-key', utf8('hellO'), signature), false);
		assert.equal(await identityKeys.verifySignature(bob.publicKey, 'sealed-key', message, signature), false);
		assert.equal(await identityKeys.verifySignature(alice.publicKey, 'sealed-key', message, signature.subarray(1)), false);
		assert.equal(await identityKeys.verifySignature(alice.publicKey, 'sealed-key', message, flip(signature, 1)), false);
	});

	it('moves between devices as PKCS#8 and keeps signing', async () => {
		const pkcs8 = await identityKeys.exportIdentityPrivateKey(alice);
		const moved = await identityKeys.importIdentityKey(pkcs8, alice.publicKey, false);
		const signature = await identityKeys.signAs(moved, 'sealed-key', utf8('x'));
		assert.equal(await identityKeys.verifySignature(alice.publicKey, 'sealed-key', utf8('x'), signature), true);
		// Imported as non-extractable: usable, never readable again.
		await assert.rejects(identityKeys.exportIdentityPrivateKey(moved));
	});

	it('refuses a private key paired with someone else\'s public key', async () => {
		const pkcs8 = await identityKeys.exportIdentityPrivateKey(alice);
		await assert.rejects(identityKeys.importIdentityKey(pkcs8, bob.publicKey, false), CryptoFormatError);
	});

	it('vouches for device keys belonging to one person, not another', async () => {
		const device = await deviceKeys.generateDeviceKeys();
		const signature = await identityKeys.signDeviceKeys(alice, 'user-alice', device.encoded);
		assert.equal(await identityKeys.verifyDeviceKeys(alice.publicKey, 'user-alice', device.encoded, signature), true);
		assert.equal(await identityKeys.verifyDeviceKeys(alice.publicKey, 'user-bob', device.encoded, signature), false);
		const other = await deviceKeys.generateDeviceKeys();
		assert.equal(await identityKeys.verifyDeviceKeys(alice.publicKey, 'user-alice', other.encoded, signature), false);
	});
});

describe('device keys', () => {
	it('encode, decode and name themselves consistently', async () => {
		const device = await deviceKeys.generateDeviceKeys();
		assert.equal(device.encoded.length, deviceKeys.ENCODED_DEVICE_KEYS_LENGTH);
		assert.deepEqual(deviceKeys.decodeDevicePublicKeys(device.encoded), device.public);
		assert.equal(toHex(deviceKeys.encodeDevicePublicKeys(device.public)), toHex(device.encoded));
		assert.equal(device.keyId.length, 16);
		assert.equal(toHex(await deviceKeys.deviceKeyIdOf(device.encoded)), toHex(device.keyId));
		const other = await deviceKeys.generateDeviceKeys();
		assert.notEqual(toHex(other.keyId), toHex(device.keyId));
	});

	it('keeps the X25519 private key unreadable', async () => {
		const device = await deviceKeys.generateDeviceKeys();
		assert.equal(device.x25519Private.extractable, false);
		await assert.rejects(crypto.subtle.exportKey('pkcs8', device.x25519Private));
	});

	it('refuses public keys of the wrong shape', async () => {
		const device = await deviceKeys.generateDeviceKeys();
		assert.throws(() => deviceKeys.decodeDevicePublicKeys(device.encoded.subarray(1)), CryptoFormatError);
		assert.throws(() => deviceKeys.decodeDevicePublicKeys(flip(device.encoded, 0)), CryptoFormatError);
		assert.throws(() => deviceKeys.decodeDevicePublicKeys(flip(device.encoded, 1)), CryptoFormatError);
	});
});

describe('hybrid key exchange', () => {
	let device;
	before(async () => {
		device = await deviceKeys.generateDeviceKeys();
	});

	it('gives the recipient the same key', async () => {
		const context = utf8('test');
		const { encapsulation, sharedKey } = await hybridEncapsulate(device.public, context);
		assert.equal(sharedKey.length, 32);
		assert.equal(toHex(await hybridDecapsulate(device, encapsulation, context)), toHex(sharedKey));
	});

	it('gives a different key for another context, another device, or a changed encapsulation', async () => {
		const context = utf8('test');
		const { encapsulation, sharedKey } = await hybridEncapsulate(device.public, context);
		const expected = toHex(sharedKey);
		assert.notEqual(toHex(await hybridDecapsulate(device, encapsulation, utf8('other'))), expected);
		const other = await deviceKeys.generateDeviceKeys();
		assert.notEqual(toHex(await hybridDecapsulate(other, encapsulation, context)), expected);
		// A changed ML-KEM ciphertext doesn't throw: implicit rejection gives an unrelated key.
		assert.notEqual(toHex(await hybridDecapsulate(device, flip(encapsulation, 500), context)), expected);
		assert.notEqual(toHex(await hybridDecapsulate(device, flip(encapsulation, 0), context)), expected);
		await assert.rejects(hybridDecapsulate(device, encapsulation.subarray(1), context), CryptoFormatError);
	});
});

describe('wrapped keys', () => {
	const descriptor = { purpose: 'note-key', scopeId: 'ws-1:note-1', epoch: 0 };

	it('round-trip under the right key and descriptor only', async () => {
		const workspaceKey = contentKeys.generateContentKey();
		const noteKey = contentKeys.generateContentKey();
		const wrapped = await contentKeys.wrapSecret(workspaceKey, noteKey, descriptor);
		assert.equal(toHex(await contentKeys.unwrapSecret(workspaceKey, wrapped, descriptor)), toHex(noteKey));

		// A genuine key in the wrong place: another note, another epoch, another kind of key.
		for (const wrong of [
			{ ...descriptor, scopeId: 'ws-1:note-2' },
			{ ...descriptor, epoch: 1 },
			{ ...descriptor, purpose: 'workspace-key' },
		]) {
			await assert.rejects(contentKeys.unwrapSecret(workspaceKey, wrapped, wrong), DecryptionError);
		}
		await assert.rejects(contentKeys.unwrapSecret(contentKeys.generateContentKey(), wrapped, descriptor), DecryptionError);
	});

	it('notice any changed byte, and refuse malformed input', async () => {
		const key = contentKeys.generateContentKey();
		const wrapped = await contentKeys.wrapSecret(key, contentKeys.generateContentKey(), descriptor);
		await assert.rejects(contentKeys.unwrapSecret(key, flip(wrapped, 0), descriptor), CryptoFormatError);
		for (const index of [2, 13, 14, wrapped.length - 1]) {
			await assert.rejects(contentKeys.unwrapSecret(key, flip(wrapped, index), descriptor), DecryptionError);
		}
		await assert.rejects(contentKeys.unwrapSecret(key, wrapped.subarray(0, 20), descriptor), CryptoFormatError);
		await assert.rejects(contentKeys.wrapSecret(key, new Uint8Array(0), descriptor), CryptoFormatError);
		await assert.rejects(contentKeys.wrapSecret(key.subarray(1), key, descriptor), CryptoFormatError);
	});
});

describe('keys sealed to a device', () => {
	const descriptor = { purpose: 'workspace-key', scopeId: 'ws-1', epoch: 0 };
	let alice;
	let bob;
	let mallory;
	let bobPhone;
	let bobLaptop;
	let recipients;
	before(async () => {
		alice = await identityKeys.generateIdentityKey();
		bob = await identityKeys.generateIdentityKey();
		mallory = await identityKeys.generateIdentityKey();
		bobPhone = await deviceKeys.generateDeviceKeys();
		bobLaptop = await deviceKeys.generateDeviceKeys();
		// What the server would serve for each of Bob's devices: keys plus Bob's signature on them.
		recipients = new Map();
		for (const device of [bobPhone, bobLaptop]) {
			recipients.set(device, {
				userId: 'user-bob',
				identityPublicKey: bob.publicKey,
				encodedDeviceKeys: device.encoded,
				deviceSignature: await identityKeys.signDeviceKeys(bob, 'user-bob', device.encoded),
			});
		}
	});

	const seal = (secret, sender = alice, recipient = bobPhone, d = descriptor) =>
		contentKeys.sealKeyForDevice({ secret, descriptor: d, recipient: recipients.get(recipient), sender });

	it('won\'t seal to a device its owner didn\'t sign', async () => {
		// The server hands out device keys; without this it could add a device of its own to Bob.
		const serverDevice = await deviceKeys.generateDeviceKeys();
		const phone = recipients.get(bobPhone);
		const attempts = [
			{ ...phone, encodedDeviceKeys: serverDevice.encoded },
			{ ...phone, encodedDeviceKeys: serverDevice.encoded, deviceSignature: await identityKeys.signDeviceKeys(mallory, 'user-bob', serverDevice.encoded) },
			{ ...phone, userId: 'user-carol' },
		];
		for (const recipient of attempts) {
			await assert.rejects(
				contentKeys.sealKeyForDevice({ secret: contentKeys.generateContentKey(), descriptor, recipient, sender: alice }),
				UntrustedKeyError,
			);
		}
	});
	const open = (sealed, senderIdentity = alice.publicKey, recipient = bobPhone, d = descriptor) =>
		contentKeys.openSealedKey({ sealed, descriptor: d, recipient, senderIdentity });

	it('opens on the recipient device, from the expected sender', async () => {
		const key = contentKeys.generateContentKey();
		assert.equal(toHex(await open(await seal(key))), toHex(key));
	});

	it('refuses a key the server (or anyone else) made and sealed itself', async () => {
		// The attack the signature exists for: encrypting to Bob's public key needs no secret.
		const sealedByMallory = await seal(contentKeys.generateContentKey(), mallory);
		await assert.rejects(open(sealedByMallory), DecryptionError);
	});

	it('refuses a row copied to another device, or opened as the wrong key or epoch', async () => {
		const sealed = await seal(contentKeys.generateContentKey());
		await assert.rejects(open(sealed, alice.publicKey, bobLaptop), DecryptionError);
		await assert.rejects(open(sealed, alice.publicKey, bobPhone, { ...descriptor, epoch: 1 }), DecryptionError);
		await assert.rejects(open(sealed, alice.publicKey, bobPhone, { ...descriptor, scopeId: 'ws-2' }), DecryptionError);
	});

	it('can\'t be passed off as another sender\'s by re-signing it', async () => {
		const sealed = await seal(contentKeys.generateContentKey());
		const body = sealed.subarray(0, sealed.length - identityKeys.SIGNATURE_LENGTH);
		// Mallory signs Alice's row as her own, over exactly what a row from her would carry.
		const malloryContext = encodeFields([
			['label', label('sealed-key')],
			['descriptor', contentKeys.encodeKeyDescriptor(descriptor)],
			['recipient', bobPhone.keyId],
			['sender', mallory.publicKey],
		]);
		const resigned = concatBytes(body, await identityKeys.signAs(mallory, 'sealed-key', concatBytes(body, malloryContext)));
		// The signature checks out, but the sender is bound into the key exchange, so it won't open.
		await assert.rejects(open(resigned, mallory.publicKey), DecryptionError);
	});

	it('notices any changed byte', async () => {
		const sealed = await seal(contentKeys.generateContentKey());
		for (const index of [2, 40, 600, 1122, 1134, sealed.length - 1]) {
			await assert.rejects(open(flip(sealed, index)), DecryptionError);
		}
		await assert.rejects(open(flip(sealed, 1)), CryptoFormatError);
		await assert.rejects(open(sealed.subarray(0, 100)), CryptoFormatError);
	});

	it('carries an identity key (PKCS#8) as well as a 32-byte key', async () => {
		const pkcs8 = await identityKeys.exportIdentityPrivateKey(alice);
		const d = { purpose: 'identity-key', scopeId: 'user-alice', epoch: 0 };
		const opened = await open(await seal(pkcs8, alice, bobPhone, d), alice.publicKey, bobPhone, d);
		assert.equal(toHex(opened), toHex(pkcs8));
	});
});

describe('recovery passphrase', () => {
	it('opens with the passphrase, however it was typed, and not with another', async () => {
		const masterKey = recovery.createRecoveryMasterKey();
		const kit = await recovery.wrapRecoveryMasterKey({ masterKey, passphrase: 'correct horse battery staple', userId: 'u1', params: FAST_KDF });
		const open = (passphrase, userId = 'u1') => recovery.openRecoveryKit({ kit, passphrase, userId });
		assert.equal(toHex(await open('correct horse battery staple')), toHex(masterKey));
		// Trailing space from a phone keyboard, and full-width letters from an IME, both fold away.
		assert.equal(toHex(await open('correct horse battery staple ')), toHex(masterKey));
		assert.equal(toHex(await open('ｃｏｒｒｅｃｔ horse battery staple')), toHex(masterKey));
		await assert.rejects(open('correct horse battery stapler'), DecryptionError);
		await assert.rejects(open('correct horse battery staple', 'u2'), DecryptionError);
	});

	it('won\'t open weaker or stranger than it was made', async () => {
		const kit = await recovery.wrapRecoveryMasterKey({
			masterKey: recovery.createRecoveryMasterKey(),
			passphrase: 'pass phrase',
			userId: 'u1',
			params: FAST_KDF,
		});
		const withT = (t) => {
			const copy = new Uint8Array(kit);
			new DataView(copy.buffer).setUint32(2, t);
			return copy;
		};
		// Changed settings change the key: the kit fails rather than opening with less work.
		await assert.rejects(recovery.openRecoveryKit({ kit: withT(3), passphrase: 'pass phrase', userId: 'u1' }), DecryptionError);
		// Out-of-range settings are refused before any work starts.
		await assert.rejects(recovery.openRecoveryKit({ kit: withT(1), passphrase: 'pass phrase', userId: 'u1' }), CryptoFormatError);
		const hugeMemory = new Uint8Array(kit);
		new DataView(hugeMemory.buffer).setUint32(6, 1024 * 1024);
		await assert.rejects(recovery.openRecoveryKit({ kit: hugeMemory, passphrase: 'pass phrase', userId: 'u1' }), CryptoFormatError);
		await assert.rejects(recovery.openRecoveryKit({ kit, passphrase: '   ', userId: 'u1' }), CryptoFormatError);
	});

	it('changing the passphrase rewraps the same master key', async () => {
		const masterKey = recovery.createRecoveryMasterKey();
		const kit = await recovery.wrapRecoveryMasterKey({ masterKey, passphrase: 'old one', userId: 'u1', params: FAST_KDF });
		const opened = await recovery.openRecoveryKit({ kit, passphrase: 'old one', userId: 'u1' });
		const newKit = await recovery.wrapRecoveryMasterKey({ masterKey: opened, passphrase: 'new one', userId: 'u1', params: FAST_KDF });
		assert.equal(toHex(await recovery.openRecoveryKit({ kit: newKit, passphrase: 'new one', userId: 'u1' })), toHex(masterKey));
		await assert.rejects(recovery.openRecoveryKit({ kit: newKit, passphrase: 'old one', userId: 'u1' }), DecryptionError);
	});

	it('brings back a workspace key and the identity key after every device is gone', async () => {
		const identity = await identityKeys.generateIdentityKey();
		const workspaceKey = contentKeys.generateContentKey();
		const masterKey = recovery.createRecoveryMasterKey();
		const kit = await recovery.wrapRecoveryMasterKey({ masterKey, passphrase: 'family recipes 1987', userId: 'u1', params: FAST_KDF });
		const wkRow = await contentKeys.wrapSecret(masterKey, workspaceKey, { purpose: 'workspace-key', scopeId: 'ws-1', epoch: 0 });
		const pkcs8 = await identityKeys.exportIdentityPrivateKey(identity);
		const idRow = await contentKeys.wrapSecret(masterKey, pkcs8, { purpose: 'identity-key', scopeId: 'u1', epoch: 0 });

		// A new device with nothing but the server's rows and the person's memory.
		const recovered = await recovery.openRecoveryKit({ kit, passphrase: 'family recipes 1987', userId: 'u1' });
		const wk = await contentKeys.unwrapSecret(recovered, wkRow, { purpose: 'workspace-key', scopeId: 'ws-1', epoch: 0 });
		assert.equal(toHex(wk), toHex(workspaceKey));
		const restoredPkcs8 = await contentKeys.unwrapSecret(recovered, idRow, { purpose: 'identity-key', scopeId: 'u1', epoch: 0 });
		const restored = await identityKeys.importIdentityKey(restoredPkcs8, identity.publicKey, false);
		const signature = await identityKeys.signAs(restored, 'device-keys', utf8('new phone'));
		assert.equal(await identityKeys.verifySignature(identity.publicKey, 'device-keys', utf8('new phone'), signature), true);
	});

	it('uses Argon2id with exactly the stated settings (a refactor must not change everyone\'s keys)', async () => {
		const salt = new Uint8Array(16).fill(7);
		const derived = await recovery.derivePassphraseKey(' pass ', salt, FAST_KDF);
		const direct = argon2id(utf8('pass'), salt, { ...FAST_KDF, dkLen: 32, personalization: label('recovery') });
		assert.equal(toHex(derived), toHex(direct));
		assert.deepEqual(recovery.DEFAULT_KDF_PARAMS, { t: 3, m: 65536, p: 4 });
	});
});
