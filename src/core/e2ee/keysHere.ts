// Whether this device holds the signed-in person's encryption keys, for the screens that depend on it:
// the panel an encrypted workspace shows without them, the bell's requests from your other devices
// (only a device with the keys can answer one), the set-up dialog. One announcement when that changes
// (keys arrived from another device or the phrase, or sign-out removed them), and every screen asks
// again, instead of each one guessing when to look.

import React from 'react';
import { deviceKeyStore } from './keyStore';
import { hasEncryptionKeysHere } from './workspaceKeys';

const listeners = new Set<() => void>();

/** Call after this device gained or lost the person's keys. */
export function announceKeysChanged(): void {
	for (const listener of listeners) listener();
}

/** Calls `listener` on every announcement. Returns the way to stop. */
export function onKeysChanged(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

/** true or false once known; null while the key store is still being read (or nobody is signed in). */
export function useKeysHere(userId: string | null): boolean | null {
	const [state, setState] = React.useState<{ userId: string | null; has: boolean | null }>({ userId, has: null });
	React.useEffect(() => {
		if (!userId) {
			setState({ userId, has: null });
			return;
		}
		let alive = true;
		const read = () => {
			void hasEncryptionKeysHere(deviceKeyStore(), userId)
				.then((has) => { if (alive) setState({ userId, has }); })
				// A key store that can't be opened reads as "no keys here": the panel then offers set-up,
				// which tells the person if storage is the problem.
				.catch(() => { if (alive) setState({ userId, has: false }); });
		};
		read();
		listeners.add(read);
		return () => {
			alive = false;
			listeners.delete(read);
		};
	}, [userId]);
	// A different person's answer never stands in for this one's.
	return state.userId === userId ? state.has : null;
}
