import React from 'react';

// Being woken about people checks (encrypted-workspaces-plan.md decision 66): App fires this when
// /ws/metadata says reason "e2ee-people" (a check moved, someone joined, someone was let in), and the
// screens that follow a check read again. Also on coming back online and the page coming back into view,
// which is how a missed wake is made up for. No timers.

/** The window event App fires when /ws/metadata says something about people checks moved. */
export const PEOPLE_NEWS_EVENT = 'freemannotes:e2ee-people';

export function useWakeOnPeopleNews(enabled: boolean, wake: () => void): void {
	const wakeRef = React.useRef(wake);
	wakeRef.current = wake;
	React.useEffect(() => {
		if (!enabled) return;
		const run = () => wakeRef.current();
		const onVisible = () => { if (document.visibilityState === 'visible') run(); };
		window.addEventListener(PEOPLE_NEWS_EVENT, run);
		window.addEventListener('online', run);
		document.addEventListener('visibilitychange', onVisible);
		return () => {
			window.removeEventListener(PEOPLE_NEWS_EVENT, run);
			window.removeEventListener('online', run);
			document.removeEventListener('visibilitychange', onVisible);
		};
	}, [enabled]);
}
