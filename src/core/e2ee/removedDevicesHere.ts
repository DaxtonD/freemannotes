// The person's devices this device has seen removed, with a removal it verified against their
// identity (decision 55). Only ever grows.
//
// A new recovery phrase is sealed to each of the person's other devices. The list of devices comes
// from the server, so a server (or anyone who can edit its database) could quietly bring a stolen
// device back and have the next phrase sealed to it. A device that has seen that device's signed
// removal keeps the fact here and refuses (recoveryChange.ts). Device key ids only, nothing secret;
// kept through sign-out on purpose, because the person's identity, and so the fact, outlives it.

const KEY_PREFIX = 'freemannotes.e2eeRemovedDevices.v1:';
const KEY_ID = /^[0-9a-f]{32}$/;

function storageKey(userId: string): string {
	return `${KEY_PREFIX}${userId}`;
}

function storage(): Storage | null {
	try {
		return typeof localStorage === 'undefined' ? null : localStorage;
	} catch {
		return null;
	}
}

export function readRemovedDevices(userId: string): Set<string> {
	const store = storage();
	if (!store || !userId) return new Set();
	try {
		const parsed: unknown = JSON.parse(store.getItem(storageKey(userId)) || '[]');
		return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string' && KEY_ID.test(id)) : []);
	} catch {
		return new Set();
	}
}

/** Add verified removals. Never takes one off. */
export function rememberRemovedDevices(userId: string, keyIds: Iterable<string>): void {
	const store = storage();
	if (!store || !userId) return;
	const known = readRemovedDevices(userId);
	let added = false;
	for (const id of keyIds) {
		const keyId = String(id || '').toLowerCase();
		if (!KEY_ID.test(keyId) || known.has(keyId)) continue;
		known.add(keyId);
		added = true;
	}
	if (!added) return;
	try {
		store.setItem(storageKey(userId), JSON.stringify([...known].sort()));
	} catch {
		// Full or refused: the server's own refusal still stands; this is the extra check.
	}
}
