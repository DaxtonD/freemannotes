// What this device remembers about its own notifications (pushHere.ts decides from it). Its own
// file with no imports, because pushManager.ts writes it and pushHere.ts reads pushManager.ts.

const ON_KEY = 'freemannotes.pushHere.v1:';
const ASKED_KEY = 'freemannotes.encryptionNotifyAsked.v1:';

function read(key: string): string | null {
	try {
		return typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
	} catch {
		return null;
	}
}

function write(key: string, value: string): void {
	try {
		if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
	} catch {
		// Storage full or refused: the card asks again next time, which is harmless.
	}
}

/** True/false once this device has subscribed or unsubscribed; null when it never has. */
export function readPushHere(deviceId: string): boolean | null {
	const value = read(ON_KEY + deviceId);
	return value === '1' ? true : value === '0' ? false : null;
}

export function rememberPushHere(deviceId: string, on: boolean): void {
	if (deviceId) write(ON_KEY + deviceId, on ? '1' : '0');
}

/** Encryption's flows asked once on this device and were answered (Turn on, Not now or Done). */
export function encryptionAskedAboutPush(deviceId: string): boolean {
	return read(ASKED_KEY + deviceId) === '1';
}

export function markEncryptionAskedAboutPush(deviceId: string): void {
	if (deviceId) write(ASKED_KEY + deviceId, '1');
}
