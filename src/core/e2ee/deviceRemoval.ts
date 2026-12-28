// Removing one of the person's devices, and acting on a removal, both by signature (decision 55).
//
// - Removing: the device doing it signs the removal with the person's identity key; the server
//   refuses an unsigned one. Only a device that holds the keys can, which is the point: a stolen
//   session has none.
// - Acting on it: a device wipes its keys only when the removal carries a signature it can verify
//   with the identity IT holds. A removal the server reports without one is not acted on: the
//   device keeps its keys and says so (useDeviceChecks), because the only ways to get there are a
//   tampered server or database.
// - Every removal a device verifies is remembered (removedDevicesHere.ts), so a new recovery phrase
//   is never sealed to a device it knows was removed, whatever the server says later.

import { toHex } from '../crypto/bytes';
import { signDeviceRemoval, verifyDeviceRemoval } from '../crypto/deviceRemovalSignature';
import { fromBase64Url, toBase64Url } from './base64url';
import type { KeyStore } from './keyStore';
import { rememberRemovedDevices } from './removedDevicesHere';

/** This device holds no keys, so it has nothing to sign a removal with. */
export class NoKeysHereError extends Error {
	constructor() {
		super('this device does not hold the keys to sign a removal');
		this.name = 'NoKeysHereError';
	}
}

export type DeviceRecord = { keyId: string; revokedAt: string | null; revocationSignature: string | null };

export type DeviceStanding = 'live' | 'removed' | 'removed-unsigned' | 'unknown';

/** Sign the removal of one of the person's devices (this one too, on sign-out) and send it. */
export async function removeOwnDevice(args: {
	store: KeyStore;
	userId: string;
	deviceKeyId: string;
	send: (deviceKeyId: string, signature: string) => Promise<unknown>;
}): Promise<void> {
	const person = await args.store.getPerson(args.userId);
	if (!person) throw new NoKeysHereError();
	const deviceKeyId = String(args.deviceKeyId || '').toLowerCase();
	const signature = await signDeviceRemoval(
		{ privateKey: person.identityPrivateKey, publicKey: person.identityPublicKey },
		{ userId: args.userId, deviceKeyId }
	);
	await args.send(deviceKeyId, toBase64Url(signature));
	rememberRemovedDevices(args.userId, [deviceKeyId]);
}

/** The devices among these whose removal is signed by this identity. */
export async function verifiedRemovals(identityPublicKey: Uint8Array, userId: string, devices: readonly DeviceRecord[]): Promise<Set<string>> {
	const verified = new Set<string>();
	for (const device of devices) {
		if (!device.revokedAt || !device.revocationSignature) continue;
		let signature: Uint8Array;
		try {
			signature = fromBase64Url(device.revocationSignature);
		} catch {
			continue;
		}
		if (await verifyDeviceRemoval(identityPublicKey, { userId, deviceKeyId: device.keyId }, signature)) verified.add(device.keyId);
	}
	return verified;
}

/**
 * Where this device stands, judged by the identity it holds: 'removed' only for a removal signed by
 * that identity; 'removed-unsigned' when the server says removed without one. Every signed removal
 * it sees, its own or another device's, is remembered on the way.
 */
export async function readThisDeviceStanding(args: {
	store: KeyStore;
	userId: string;
	listDevices: () => Promise<DeviceRecord[]>;
}): Promise<DeviceStanding> {
	const person = await args.store.getPerson(args.userId);
	if (!person) return 'unknown';
	const devices = await args.listDevices();
	const verified = await verifiedRemovals(person.identityPublicKey, args.userId, devices);
	rememberRemovedDevices(args.userId, verified);
	const keyId = toHex(person.device.keyId);
	const mine = devices.find((device) => device.keyId === keyId);
	if (!mine) return 'unknown';
	if (!mine.revokedAt) return 'live';
	return verified.has(keyId) ? 'removed' : 'removed-unsigned';
}
