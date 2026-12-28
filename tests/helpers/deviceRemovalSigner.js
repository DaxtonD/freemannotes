'use strict';

// A real identity key for server tests that remove a device (decision 55): the server now refuses a
// removal without the person's identity signature, so a test person needs a key that can make one.
// Signs with the app's own code, so a test that passes proves the two sides agree on the bytes.

require('ts-node/register/transpile-only');

const { generateIdentityKey } = require('../../src/core/crypto/identityKeys.ts');
const { signDeviceRemoval } = require('../../src/core/crypto/deviceRemovalSignature.ts');
const { toBase64Url } = require('../../src/core/e2ee/base64url.ts');

/**
 * @returns {Promise<{ publicKey: Buffer, sign: (userId: string, deviceKeyId: string) => Promise<string> }>}
 *   `publicKey` goes in the e2ee_identity row; `sign` makes the base64url signature a removal sends.
 */
async function makeSigningIdentity() {
	const identity = await generateIdentityKey();
	return {
		publicKey: Buffer.from(identity.publicKey),
		sign: async (userId, deviceKeyId) => toBase64Url(await signDeviceRemoval(identity, { userId, deviceKeyId })),
	};
}

module.exports = { makeSigningIdentity };
