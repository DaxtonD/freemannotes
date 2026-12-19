import React from 'react';

// An on/off appearance setting kept on this device, in local storage only. For switches that
// aren't worth the server-synced device preferences (App.tsx, the API, a migration): default
// banners (noteBannerDefaults.ts) and whether a card takes its banner's colours
// (noteBannerCardColors.ts). Everything showing it follows the moment it changes.

export type LocalToggle = {
	get: () => boolean;
	set: (on: boolean) => void;
	subscribe: (listener: () => void) => () => void;
	/** The current value, kept current. */
	use: () => boolean;
};

export function createLocalToggle(storageKey: string, defaultOn: boolean): LocalToggle {
	const listeners = new Set<() => void>();
	let cache: boolean | null = null;
	const get = (): boolean => {
		if (cache === null) {
			let stored: string | null = null;
			try {
				stored = window.localStorage.getItem(storageKey);
			} catch {
				// Storage blocked: the default it is.
			}
			cache = stored === '1' ? true : stored === '0' ? false : defaultOn;
		}
		return cache;
	};
	const subscribe = (listener: () => void): (() => void) => {
		listeners.add(listener);
		return () => {
			listeners.delete(listener);
		};
	};
	return {
		get,
		set: (on) => {
			cache = on;
			try {
				window.localStorage.setItem(storageKey, on ? '1' : '0');
			} catch {
				// Storage blocked: it still holds for this session.
			}
			for (const listener of listeners) listener();
		},
		subscribe,
		use: () => React.useSyncExternalStore(subscribe, get, get),
	};
}
