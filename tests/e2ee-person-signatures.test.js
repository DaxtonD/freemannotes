'use strict';

// What a device signs after checking another person (src/core/crypto/personSignatures.ts) must be the
// exact bytes the server verifies (server/e2eeAdmission.js trustMessage, admissionMessage): held side
// by side here, so one can't change without the other.

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const client = require('../src/core/crypto/personSignatures.ts');
const identityKeys = require('../src/core/crypto/identityKeys.ts');
const server = require('../server/e2eeAdmission');
const { verifyIdentitySignature } = require('../server/e2eeKeys');

describe('person signatures: the device and the server agree on every byte', () => {
	it('a trust row', async () => {
		const [me, them, key] = [randomUUID(), randomUUID(), randomBytes(32)];
		assert.deepEqual(Buffer.from(client.trustMessage(me, them, key)), server.trustMessage(me, them, key));
		const identity = await identityKeys.generateIdentityKey();
		const signature = Buffer.from(await client.signTrust(identity, me, them, key));
		assert.equal(verifyIdentitySignature(Buffer.from(identity.publicKey), 'person-trust', server.trustMessage(me, them, key), signature), true);
		assert.equal(await client.verifyTrust(identity.publicKey, me, them, key, signature), true);
		// Anyone else's signature, or the same signature over someone else, doesn't count.
		const other = await identityKeys.generateIdentityKey();
		assert.equal(await client.verifyTrust(other.publicKey, me, them, key, signature), false);
		assert.equal(await client.verifyTrust(identity.publicKey, me, randomUUID(), key, signature), false);
		assert.equal(await client.verifyTrust(identity.publicKey, me, them, randomBytes(32), signature), false);
	});

	it("the device's list of people it checked ignores any row this person didn't sign", async () => {
		const { loadTrustedPeople, isTrusted } = require('../src/core/e2ee/trustedPeople.ts');
		const me = await identityKeys.generateIdentityKey();
		const server = await identityKeys.generateIdentityKey();
		const [userId, dan, eve] = [randomUUID(), randomUUID(), randomUUID()];
		const [danKey, eveKey] = [randomBytes(32), randomBytes(32)];
		const b64 = (bytes) => Buffer.from(bytes).toString('base64url');
		const rows = [
			{ subjectUserId: dan, subjectIdentityKey: b64(danKey), signature: b64(await client.signTrust(me, userId, dan, danKey)), createdAt: '' },
			// Made up by the server, signed with some other key: not this person's doing.
			{ subjectUserId: eve, subjectIdentityKey: b64(eveKey), signature: b64(await client.signTrust(server, userId, eve, eveKey)), createdAt: '' },
			// This person's signature, moved onto another key.
			{ subjectUserId: eve, subjectIdentityKey: b64(eveKey), signature: b64(await client.signTrust(me, userId, dan, danKey)), createdAt: '' },
		];
		const trusted = await loadTrustedPeople({ api: { readOwnTrust: async () => rows }, userId, ownIdentityPublicKey: me.publicKey });
		assert.equal(isTrusted(trusted, dan, danKey), true);
		assert.equal(isTrusted(trusted, eve, eveKey), false);
		assert.deepEqual([...trusted.keys()], [dan]);
	});

	it('an admission, and it is no trust row', async () => {
		const [workspace, them, key] = [randomUUID(), randomUUID(), randomBytes(32)];
		assert.deepEqual(Buffer.from(client.admissionMessage(workspace, them, key)), server.admissionMessage(workspace, them, key));
		const identity = await identityKeys.generateIdentityKey();
		const signature = Buffer.from(await client.signAdmission(identity, workspace, them, key));
		assert.equal(verifyIdentitySignature(Buffer.from(identity.publicKey), 'admission', server.admissionMessage(workspace, them, key), signature), true);
		assert.equal(verifyIdentitySignature(Buffer.from(identity.publicKey), 'person-trust', server.admissionMessage(workspace, them, key), signature), false, 'a signature for one purpose is never another');
	});
});
