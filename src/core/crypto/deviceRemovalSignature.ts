// What a device signs, with the person's identity key, to remove one of their devices (plan
// decision 55).
//
// The server refuses a removal without it, so a stolen session alone (no device, so no keys) can't
// remove anything. And a device wipes its own keys only on a removal it can verify with the identity
// it holds, so nobody who can only edit the server's database can make it do so.
//
// server/e2eeKeys.js (deviceRemovalMessage) builds the same bytes; tests/e2ee-device-removal.test.js
// signs here and verifies there, so the two can't drift apart quietly. The device key id is the
// 32-character lowercase hex form used everywhere else.

import { type Bytes, encodeFields, utf8 } from './bytes';
import { type IdentityKeyPair, signAs, verifySignature } from './identityKeys';

export type DeviceRemoval = { userId: string; deviceKeyId: string };

export function deviceRemovalMessage(removal: DeviceRemoval): Bytes {
	return encodeFields([
		['user', utf8(removal.userId)],
		['device', utf8(removal.deviceKeyId)],
	]);
}

export async function signDeviceRemoval(identity: IdentityKeyPair, removal: DeviceRemoval): Promise<Bytes> {
	return signAs(identity, 'device-removal', deviceRemovalMessage(removal));
}

export async function verifyDeviceRemoval(identityPublicKey: Uint8Array, removal: DeviceRemoval, signature: Uint8Array): Promise<boolean> {
	return verifySignature(identityPublicKey, 'device-removal', deviceRemovalMessage(removal), signature);
}
