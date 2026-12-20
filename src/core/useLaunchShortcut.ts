import React from 'react';

/**
 * Home-screen shortcuts: long-press the app icon on Android, right-click it in the Windows taskbar.
 *
 * Each one is declared in the manifest (vite.config.ts, `shortcuts`) as `/?shortcut=<action>`, so
 * the app opens on its normal start page and this hook does the rest. iPhones don't offer shortcuts
 * for home-screen apps at all, so there it simply never fires.
 *
 * It waits for `ready` (signed in, with the active workspace and its role known) rather than for a
 * timer: on a phone with two bars that moment can take seconds, and with the cached workspace list
 * it comes straight away offline. The parameter comes out of the address bar as soon as it's read,
 * so a reload, or Back from the editor, can't open a second note.
 */
export type LaunchShortcut = 'new-note' | 'new-checklist' | 'new-drawing' | 'quick-reminder';

const LAUNCH_SHORTCUTS: readonly LaunchShortcut[] = ['new-note', 'new-checklist', 'new-drawing', 'quick-reminder'];
const SHORTCUT_PARAM = 'shortcut';

/** The shortcut in this address, or null. Exported for the tests. */
export function readLaunchShortcut(search: string): LaunchShortcut | null {
	const value = new URLSearchParams(search).get(SHORTCUT_PARAM);
	return (LAUNCH_SHORTCUTS as readonly string[]).includes(value ?? '') ? (value as LaunchShortcut) : null;
}

/** The same address without the shortcut, and everything else kept. Exported for the tests. */
export function stripLaunchShortcut(href: string): string {
	const url = new URL(href);
	url.searchParams.delete(SHORTCUT_PARAM);
	return `${url.pathname}${url.search}${url.hash}`;
}

export function useLaunchShortcut(ready: boolean, run: (shortcut: LaunchShortcut) => void): void {
	// Read once, at mount: the address this app was launched with. Later navigation isn't a launch.
	const pendingRef = React.useRef<LaunchShortcut | null>(
		typeof window === 'undefined' ? null : readLaunchShortcut(window.location.search),
	);
	const runRef = React.useRef(run);
	runRef.current = run;

	React.useEffect(() => {
		const shortcut = pendingRef.current;
		if (!shortcut) return;
		// Out of the address bar now, even before we're ready, so nothing else trips over it.
		try {
			window.history.replaceState(window.history.state, '', stripLaunchShortcut(window.location.href));
		} catch {
			/* An address we can't rewrite still opens the note once: pendingRef is the guard. */
		}
		if (!ready) return;
		pendingRef.current = null;
		runRef.current(shortcut);
	}, [ready]);
}
