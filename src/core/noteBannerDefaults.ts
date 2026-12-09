import React from 'react';
import type * as Y from 'yjs';
import { guessNoteBannerCategory, type NoteBannerCategory } from './noteBannerCategoryGuess';
import { readEffectiveNoteBannerFile, readSharedNoteBannerFile } from './noteBanners';
import { getUserNoteBannerFile, hasUserNoteBannerPref, subscribeNoteBannerPrefs } from './noteBannerPreferences';

// Default banners: a note nobody has given a banner gets one anyway, guessed from its title (or
// its first line) and, failing that, from what kind of note it is. Once the banners were redrawn,
// the cards without one looked like the boring relatives at the party (his words, roughly).
//
// The default is worked out on the fly and NEVER saved. Banners are a per-user choice that can
// also come from the note itself (readEffectiveNoteBannerFile), and writing a guess into either
// would mean a write per note, for every note anyone has ever made, synced to everyone. Shown, not
// stored, it costs nothing: switching defaults on or off changes every note at once, old ones
// included; it works offline; and the moment you pick a banner, or pick "No banner", that's an
// explicit choice and the default is gone for that note.
//
// The switch is this device's, on unless turned off (Appearance), and kept in local storage only.
// It's an appearance setting like the card height, but those go through the server-synced device
// preferences, and that plumbing (App.tsx, the API, a migration) costs far more than a switch that
// almost nobody will flip. Easy to move there later if it ever needs to follow you around.

const STORAGE_KEY = 'freemannotes.defaultNoteBanners.v1';
const listeners = new Set<() => void>();
let enabledCache: boolean | null = null;

export function areDefaultNoteBannersEnabled(): boolean {
	if (enabledCache === null) {
		try {
			enabledCache = window.localStorage.getItem(STORAGE_KEY) !== '0';
		} catch {
			enabledCache = true;
		}
	}
	return enabledCache;
}

export function setDefaultNoteBannersEnabled(enabled: boolean): void {
	enabledCache = enabled;
	try {
		window.localStorage.setItem(STORAGE_KEY, enabled ? '1' : '0');
	} catch {
		// Storage blocked: it still holds for this session.
	}
	for (const listener of listeners) listener();
}

export function subscribeDefaultNoteBanners(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

export function useDefaultNoteBannersEnabled(): boolean {
	return React.useSyncExternalStore(subscribeDefaultNoteBanners, areDefaultNoteBannersEnabled, areDefaultNoteBannersEnabled);
}

/** When the title and text say nothing: the banner for the kind of note it is. */
const TYPE_DEFAULTS: Record<'text' | 'checklist' | 'drawing', NoteBannerCategory> = {
	text: 'notes',
	checklist: 'checklist',
	drawing: 'drawing',
};

/** The banner a note gets when nobody picked one. Always something: the type default is the floor. */
export function defaultNoteBannerFile(title: string, body: string | null | undefined, type: string | null | undefined): string {
	const kind = type === 'checklist' || type === 'drawing' ? type : 'text';
	return `${guessNoteBannerCategory(title, body) ?? TYPE_DEFAULTS[kind]}.svg`;
}

/**
 * Has anyone chosen this note's banner: this user (a banner, or "No banner"), or the note itself?
 *
 * The note's own value only counts when it's an actual banner. Every note is CREATED with
 * `bannerFile: null` in its shared metadata (noteModel.ts), so "the key is there and it's null"
 * means "this note exists", not "someone chose no banner". Treating it as a choice made every
 * loaded note refuse its default, and since the placeholder cards drawn before a note loads don't
 * carry the key, each card showed a default and then lost it as its note arrived: a 143px jump
 * per card (caught by e2e/fresh-install-grid.spec.ts). Choosing "No banner" is a per-user choice
 * now (noteBannerPreferences.ts), and that one still counts.
 */
export function hasExplicitNoteBanner(noteId: string, metadata: Y.Map<any>): boolean {
	return hasUserNoteBannerPref(noteId) || readSharedNoteBannerFile(metadata) !== null;
}

/** The explicit choice and whether there is one, kept current with this user's picks and the note's metadata. */
export function useChosenNoteBanner(noteId: string, metadata: Y.Map<any>): { file: string | null; explicit: boolean } {
	const subscribe = React.useCallback((onChange: () => void) => {
		const unsubscribePrefs = subscribeNoteBannerPrefs(onChange);
		const observer = (): void => onChange();
		metadata.observe(observer);
		return () => {
			unsubscribePrefs();
			metadata.unobserve(observer);
		};
	}, [metadata]);
	const readFile = (): string | null => readEffectiveNoteBannerFile(metadata, getUserNoteBannerFile(noteId), hasUserNoteBannerPref(noteId));
	const readExplicit = (): boolean => hasExplicitNoteBanner(noteId, metadata);
	const file = React.useSyncExternalStore(subscribe, readFile, readFile);
	const explicit = React.useSyncExternalStore(subscribe, readExplicit, readExplicit);
	return { file, explicit };
}

/**
 * The banner a note shows: its chosen one if anyone chose (including choosing none), otherwise the
 * default when defaults are on. `isDefault` says which, for the banner picker: a default isn't a
 * choice, so the picker mustn't show "No banner" as picked while a default banner is on screen.
 *
 * `body` is only consulted when the title says nothing; pass the start of the note's text (the
 * guesser reads 160 characters at most), or null for notes whose text isn't worth reading.
 */
export function useDisplayedNoteBannerFile(
	noteId: string,
	metadata: Y.Map<any>,
	content: { title: string; body?: string | null; type: string | null | undefined },
): { file: string | null; isDefault: boolean } {
	const chosen = useChosenNoteBanner(noteId, metadata);
	const enabled = useDefaultNoteBannersEnabled();
	const { title, body, type } = content;
	const fallback = React.useMemo(
		() => (!chosen.explicit && enabled ? defaultNoteBannerFile(title, body, type) : null),
		[body, chosen.explicit, enabled, title, type],
	);
	return chosen.explicit ? { file: chosen.file, isDefault: false } : { file: fallback, isDefault: fallback !== null };
}
