// The person's own devices that open their encrypted workspaces, as last listed by the server, so
// Preferences > Encryption can show the list straight away and without a connection (canvas board 7:
// "the lists show what was last known"). Drawing it from the first frame also keeps the sections under
// it from jumping down when the server's answer lands.
//
// Only what the list shows: a device's key id, the app's device id (which gives its name) and when it
// was set up. No keys. Forgotten on a sign-out the server confirmed, with the other caches.

import type { OwnKeyDevice } from './pairingApi';

function cacheKey(userId: string): string {
	return `freemannotes.e2eeDevices.v1:${userId}`;
}

export function readCachedOwnDevices(userId: string): OwnKeyDevice[] | null {
	try {
		const raw = JSON.parse(window.localStorage.getItem(cacheKey(userId)) || 'null') as unknown;
		if (!Array.isArray(raw)) return null;
		return raw
			.filter((row): row is OwnKeyDevice => Boolean(row) && typeof (row as OwnKeyDevice).keyId === 'string')
			.map((row) => ({ keyId: row.keyId, appDeviceId: String(row.appDeviceId || ''), createdAt: String(row.createdAt || '') }));
	} catch {
		return null;
	}
}

export function writeCachedOwnDevices(userId: string, devices: OwnKeyDevice[]): void {
	try {
		window.localStorage.setItem(cacheKey(userId), JSON.stringify(devices.map((d) => ({ keyId: d.keyId, appDeviceId: d.appDeviceId, createdAt: d.createdAt }))));
	} catch {
		// Storage full or blocked: the list is asked for again next time.
	}
}

export function forgetCachedOwnDevices(userId: string): void {
	try {
		window.localStorage.removeItem(cacheKey(userId));
	} catch {
		// Nothing to forget.
	}
}
