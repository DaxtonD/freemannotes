// Passkey copies of the keys, as this page keeps track of them (passkeyCopy.ts has what they are).
//
// Two jobs:
//   - After every fingerprint check on a device holding the keys, make sure the passkey that answered
//     has a copy (keepPasskeyCopiesFor, registered while someone is signed in). No extra touch: the
//     secret comes with the check the person was doing anyway.
//   - Remember which passkeys have one, so the locked workspace panel and Preferences can say so
//     without a connection. Only passkey ids and a number are kept, never a secret or a copy: the
//     same ids the lock's own cache holds.

import { setFingerprintSecretListener } from '../appLock';
import { deviceKeyStore } from './keyStore';
import { keepPasskeyCopy, type PasskeyCopyApi } from './passkeyCopy';
import { createPasskeyCopyApi, createRecoveryChangeApi } from './pairingApi';
import { pickUpRecoveryDelivery } from './recoveryChange';

export type KnownPasskeyCopies = { generation: number | null; credentialIds: string[] };

const CHANGED_EVENT = 'freemannotes:passkey-copies-changed';

function cacheKey(userId: string): string {
	return `freemannotes.passkeyCopies.v1:${userId}`;
}

/** What was last known, or null if this device has never been told. */
export function readCachedPasskeyCopies(userId: string): KnownPasskeyCopies | null {
	try {
		const raw = JSON.parse(window.localStorage.getItem(cacheKey(userId)) || 'null') as Partial<KnownPasskeyCopies> | null;
		if (!raw || typeof raw !== 'object') return null;
		const generation = typeof raw.generation === 'number' && Number.isSafeInteger(raw.generation) && raw.generation >= 0 ? raw.generation : null;
		const credentialIds = Array.isArray(raw.credentialIds) ? raw.credentialIds.filter((id): id is string => typeof id === 'string') : [];
		return { generation, credentialIds };
	} catch {
		return null;
	}
}

function writeCache(userId: string, known: KnownPasskeyCopies): void {
	try {
		window.localStorage.setItem(cacheKey(userId), JSON.stringify(known));
	} catch {
		// Storage full or blocked: the screens ask the server again next time.
	}
	window.dispatchEvent(new CustomEvent(CHANGED_EVENT, { detail: { userId } }));
}

export function forgetPasskeyCopies(userId: string): void {
	try {
		window.localStorage.removeItem(cacheKey(userId));
	} catch {
		// Nothing to forget.
	}
}

export function onPasskeyCopiesChanged(listener: (userId: string) => void): () => void {
	const handler = (event: Event) => listener(String((event as CustomEvent<{ userId: string }>).detail?.userId ?? ''));
	window.addEventListener(CHANGED_EVENT, handler);
	return () => window.removeEventListener(CHANGED_EVENT, handler);
}

/** The real routes, with every answer remembered for the screens. */
export function passkeyCopyApiFor(userId: string): PasskeyCopyApi {
	const api = createPasskeyCopyApi();
	return {
		async listCopies() {
			const listed = await api.listCopies();
			writeCache(userId, { generation: listed.generation, credentialIds: listed.copies.map((copy) => copy.credentialId) });
			return listed;
		},
		async putCopy(credentialId, body) {
			await api.putCopy(credentialId, body);
			const known = readCachedPasskeyCopies(userId);
			const credentialIds = known && known.generation === body.generation ? known.credentialIds : [];
			writeCache(userId, { generation: body.generation, credentialIds: [...new Set([...credentialIds, credentialId])] });
		},
	};
}

/** Asks the server which passkeys have copies; the answer lands in the cache (and its event). */
export async function refreshPasskeyCopies(userId: string): Promise<KnownPasskeyCopies> {
	const listed = await passkeyCopyApiFor(userId).listCopies();
	return { generation: listed.generation, credentialIds: listed.copies.map((copy) => copy.credentialId) };
}

/**
 * While this person is signed in here: every fingerprint check's secret makes sure that passkey has a
 * copy. One at a time, so two checks close together don't both send one. Returns the way to stop.
 */
export function keepPasskeyCopiesFor(userId: string): () => void {
	let queue: Promise<void> = Promise.resolve();
	let stopped = false;
	const stopListening = setFingerprintSecretListener((credentialId, prfSecret) => {
		queue = queue.then(async () => {
			try {
				if (stopped) return;
				const keep = () => keepPasskeyCopy({ store: deviceKeyStore(), api: passkeyCopyApiFor(userId), userId, credentialId, prfSecret });
				if ((await keep()) !== 'stale') return;
				// A new phrase was made elsewhere: pick up its key, then copy that one.
				const picked = await pickUpRecoveryDelivery({ store: deviceKeyStore(), api: createRecoveryChangeApi(), userId });
				if (picked === 'picked-up') await keep();
				else console.info('[e2ee] this device holds keys from before a new recovery phrase; no passkey copy made');
			} catch (error) {
				// Offline, or refused: the next unlock tries again, with no extra touch.
				console.warn('[e2ee] could not make sure this passkey has a copy of the keys', error);
			} finally {
				prfSecret.fill(0);
			}
		});
	});
	return () => {
		stopped = true;
		stopListening();
	};
}
