'use strict';

// Known-answer tests for the encryption core (src/core/crypto/): the published test vectors for
// every primitive it relies on. They prove the wiring (key formats, IV and tag layout, which bytes
// go where), and that the ML-KEM and Argon2 libraries give the same answers as independent
// implementations. If one of these fails after a dependency or Node/browser update, stop: nothing
// else in the core can be trusted until it's understood.
//
// Run individually:  node --test tests/crypto-known-answers.test.js

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { ml_kem768 } = require('@noble/post-quantum/ml-kem.js');
const { shake128 } = require('@noble/hashes/sha3.js');
const { argon2id } = require('@noble/hashes/argon2.js');
const primitives = require('../src/core/crypto/primitives.ts');
const { importIdentityKey } = require('../src/core/crypto/identityKeys.ts');
const { fromHex, toHex } = require('../src/core/crypto/bytes.ts');
const { CryptoFormatError, DecryptionError } = require('../src/core/crypto/errors.ts');

const b64u = (hex) => Buffer.from(hex, 'hex').toString('base64url');

describe('crypto known answers', () => {
	it('this runtime has every algorithm the core needs', async () => {
		assert.deepEqual(await primitives.checkCryptoSupport(), { ok: true, missing: [] });
	});

	it('X25519 matches RFC 7748 section 6.1, both directions', async () => {
		const alice = { d: '77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a', x: '8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a' };
		const bob = { d: '5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb', x: 'de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f' };
		const shared = '4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742';
		const importPrivate = (k) =>
			crypto.subtle.importKey('jwk', { kty: 'OKP', crv: 'X25519', d: b64u(k.d), x: b64u(k.x) }, { name: 'X25519' }, false, ['deriveBits']);

		const fromAlice = await primitives.x25519(await importPrivate(alice), await primitives.importX25519Public(fromHex(bob.x)));
		const fromBob = await primitives.x25519(await importPrivate(bob), await primitives.importX25519Public(fromHex(alice.x)));
		assert.equal(toHex(fromAlice), shared);
		assert.equal(toHex(fromBob), shared);
	});

	it('X25519 refuses low-order public keys instead of agreeing on a known secret', async () => {
		const pair = await primitives.generateX25519(false);
		for (const lowOrder of ['00'.repeat(32), '01' + '00'.repeat(31)]) {
			await assert.rejects(
				(async () => primitives.x25519(pair.privateKey, await primitives.importX25519Public(fromHex(lowOrder))))(),
				CryptoFormatError,
			);
		}
	});

	it('Ed25519 matches RFC 8032 section 7.1 tests 1 and 2, through the identity import path', async () => {
		const vectors = [
			{
				seed: '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60',
				pub: 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a',
				message: '',
				signature: 'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b',
			},
			{
				seed: '4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb',
				pub: '3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c',
				message: '72',
				signature: '92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00',
			},
		];
		for (const vector of vectors) {
			// PKCS#8 for Ed25519 is a fixed 16-byte prefix plus the 32-byte seed.
			const pkcs8 = fromHex('302e020100300506032b657004220420' + vector.seed);
			const identity = await importIdentityKey(pkcs8, fromHex(vector.pub), false);
			const signature = await primitives.ed25519Sign(identity.privateKey, fromHex(vector.message));
			assert.equal(toHex(signature), vector.signature);
			const publicKey = await primitives.importEd25519Public(fromHex(vector.pub));
			assert.equal(await primitives.ed25519Verify(publicKey, signature, fromHex(vector.message)), true);
		}
	});

	it('HKDF-SHA-256 matches RFC 5869 test cases 1 and 3', async () => {
		const ikm = fromHex('0b'.repeat(22));
		const case1 = await primitives.hkdf(ikm, fromHex('000102030405060708090a0b0c'), fromHex('f0f1f2f3f4f5f6f7f8f9'), 42);
		assert.equal(toHex(case1), '3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865');
		// Case 3 has an empty salt and info: the core relies on "empty salt = zeros".
		const case3 = await primitives.hkdf(ikm, new Uint8Array(0), new Uint8Array(0), 42);
		assert.equal(toHex(case3), '8da4e775a563c18f715f802a063c5a31b8a11f5c5ee1879ec3454e5f3c738d2d9d201395faa4b61a96c8');
	});

	it('AES-256-GCM matches the GCM specification test cases 13, 14 and 16 (ciphertext then tag)', async () => {
		const cases = [
			{ key: '00'.repeat(32), iv: '00'.repeat(12), plaintext: '', aad: '', out: '530f8afbc74536b9a963b4f1c4cb738b' },
			{ key: '00'.repeat(32), iv: '00'.repeat(12), plaintext: '00'.repeat(16), aad: '', out: 'cea7403d4d606b6e074ec5d3baf39d18' + 'd0d1c8a799996bf0265b98b5d48ab919' },
			{
				key: 'feffe9928665731c6d6a8f9467308308feffe9928665731c6d6a8f9467308308',
				iv: 'cafebabefacedbaddecaf888',
				plaintext: 'd9313225f88406e5a55909c5aff5269a86a7a9531534f7da2e4c303d8a318a721c3c0c95956809532fcf0e2449a6b525b16aedf5aa0de657ba637b39',
				aad: 'feedfacedeadbeeffeedfacedeadbeefabaddad2',
				out:
					'522dc1f099567d07f47f37a32a84427d643a8cdcbfe5c0c97598a2bd2555d1aa8cb08e48590dbb3da7b08b1056828838c5f61e6393ba7a0abcc9f662' +
					'76fc6ece0f4e1768cddf8853bb2d551b',
			},
		];
		for (const c of cases) {
			const key = await primitives.importAesGcmKey(fromHex(c.key));
			const sealed = await primitives.aesGcmEncrypt(key, fromHex(c.iv), fromHex(c.plaintext), fromHex(c.aad));
			assert.equal(toHex(sealed), c.out);
			const opened = await primitives.aesGcmDecrypt(key, fromHex(c.iv), sealed, fromHex(c.aad), 'test');
			assert.equal(toHex(opened), c.plaintext);
			const tampered = new Uint8Array(sealed);
			tampered[tampered.length - 1] ^= 1;
			await assert.rejects(primitives.aesGcmDecrypt(key, fromHex(c.iv), tampered, fromHex(c.aad), 'test'), DecryptionError);
		}
	});

	// Go's crypto/mlkem TestAccumulated (src/crypto/mlkem/mlkem_test.go): 10,000 key generations,
	// encapsulations and decapsulations (including implicit rejection of a random ciphertext),
	// every output folded into one SHAKE-128 hash. A different implementation agreeing on this hash
	// means agreeing on all 40,000 outputs. (C2SP/CCTV publishes a hash under the same name but its
	// README describes a different procedure; Go's is the one with its source visible.)
	it('ML-KEM-768 agrees with Go on 10,000 accumulated vectors', () => {
		const input = shake128.create({});
		const output = shake128.create({});
		for (let i = 0; i < 10000; i++) {
			const seed = input.xof(64);
			const message = input.xof(32);
			const { publicKey, secretKey } = ml_kem768.keygen(seed);
			const { cipherText, sharedSecret } = ml_kem768.encapsulate(publicKey, message);
			assert.equal(toHex(ml_kem768.decapsulate(cipherText, secretKey)), toHex(sharedSecret));
			const rejected = ml_kem768.decapsulate(input.xof(1088), secretKey);
			output.update(publicKey);
			output.update(cipherText);
			output.update(sharedSecret);
			output.update(rejected);
		}
		assert.equal(toHex(output.xof(32)), '8a518cc63da366322a8e7a818c7a0d63483cb3528d34a4cf42f35d5ad73f22fc');
	});

	it('Argon2id matches RFC 9106 section 5.3', () => {
		const tag = argon2id(new Uint8Array(32).fill(1), new Uint8Array(16).fill(2), {
			t: 3,
			m: 32,
			p: 4,
			key: new Uint8Array(8).fill(3),
			personalization: new Uint8Array(12).fill(4),
			dkLen: 32,
		});
		assert.equal(toHex(tag), '0d640df58d78766c08c037a34a8b53c9d01ef0452d75b65eb52520e96b01e659');
	});
});
