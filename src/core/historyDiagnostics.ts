/**
 * Back-button recorder for the ?syncDiag=1 report. Inert unless syncDiag turns it on.
 *
 * Added 2026-12-22 for one report on an Android PWA: open a note, press Done, land on the grid,
 * press Back, and the note opens again instead of the "press back again to exit" prompt. Closing
 * the same note with Back instead of Done behaves. The code that writes history reads correctly
 * for the ordinary case, and the Android back button has a long record here of punishing anyone
 * who reasons about it from the source, so this writes down what actually happens: every entry
 * pushed, replaced and stepped back over, every landing, and whether Chrome counted a tap at that
 * moment. Chrome's back button skips entries a page added without one, which is the obvious
 * suspect for "Done and Back leave different stacks", and only a recording can confirm it.
 *
 * Keeps the LAST steps, not the first: the interesting part is whatever happened just before the
 * report was copied, usually well into a session.
 */
import { OVERLAY_HISTORY_KEY } from './overlayHistory';

const MAX_STEPS = 80;
const steps: Array<{ at: number; label: string }> = [];
let enabled = false;
let clock: () => number = () => 0;

function shortId(id: unknown): string {
	return typeof id === 'string' && id ? id.slice(0, 8) : '?';
}

/** One history state, small enough to read in a list: whose entry it is and what it shows. */
export function describeHistoryEntry(state: unknown): string {
	if (state === null || state === undefined) return 'null';
	if (typeof state !== 'object') return typeof state;
	const record = state as Record<string, unknown>;
	if (record[OVERLAY_HISTORY_KEY] === true) {
		const snapshot = (record.snapshot ?? {}) as Record<string, unknown>;
		const parts = [record.kind === 'root' ? 'ROOT' : 'app'];
		parts.push(snapshot.selectedNoteId ? `note=${shortId(snapshot.selectedNoteId)}` : 'grid');
		if (typeof snapshot.sidebarView === 'string' && snapshot.sidebarView !== 'notes') parts.push(snapshot.sidebarView);
		const chain = Array.isArray(snapshot.noteNavHistory) ? snapshot.noteNavHistory.length : 0;
		if (chain > 1) parts.push(`chain=${chain}`);
		for (const flag of ['isMobileSidebarOpen', 'isFabOpen', 'isMobileSearchOpen', 'isPreferencesOpen']) {
			if (snapshot[flag] === true) parts.push(flag.replace(/^is|Open$/g, '').toLowerCase());
		}
		return `[${parts.join(' ')}]`;
	}
	const keys = Object.keys(record);
	return keys.length > 0 ? `{${keys.join('+')}}` : '{}';
}

function tapState(): string {
	const activation = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
	if (!activation) return '';
	return activation.isActive ? ' tap=yes' : ' tap=no';
}

/** A line of its own in the history list: which way the app's own code went at a fork. */
export function recordHistoryNote(label: string): void {
	if (!enabled) return;
	steps.push({ at: Math.round(clock()), label });
	if (steps.length > MAX_STEPS) steps.shift();
}

export function installHistoryRecorder(now: () => number): void {
	if (enabled || typeof window === 'undefined') return;
	enabled = true;
	clock = now;
	const history = window.history;
	const push = history.pushState.bind(history);
	const replace = history.replaceState.bind(history);
	const back = history.back.bind(history);
	const go = history.go.bind(history);
	const forward = history.forward.bind(history);
	history.pushState = (state: unknown, unused: string, url?: string | URL | null) => {
		const over = describeHistoryEntry(history.state);
		push(state, unused, url);
		recordHistoryNote(`push    ${describeHistoryEntry(state)} over ${over}  len=${history.length}${tapState()}`);
	};
	history.replaceState = (state: unknown, unused: string, url?: string | URL | null) => {
		const was = describeHistoryEntry(history.state);
		replace(state, unused, url);
		recordHistoryNote(`replace ${was} -> ${describeHistoryEntry(state)}  len=${history.length}`);
	};
	history.back = () => {
		recordHistoryNote(`back()  from ${describeHistoryEntry(history.state)}  len=${history.length}${tapState()}`);
		back();
	};
	history.go = (delta?: number) => {
		recordHistoryNote(`go(${delta ?? 0})  from ${describeHistoryEntry(history.state)}  len=${history.length}${tapState()}`);
		go(delta);
	};
	history.forward = () => {
		recordHistoryNote(`forward() from ${describeHistoryEntry(history.state)}  len=${history.length}`);
		forward();
	};
	// Capture phase, so the landing is written down before any handler reacts to it.
	window.addEventListener('popstate', (event) => {
		recordHistoryNote(`LANDED  ${describeHistoryEntry(event.state)}  len=${history.length}`);
	}, { capture: true });
}

export function historyReportLines(): string[] {
	if (!enabled) return [];
	const lines = [
		`--- BACK BUTTON / HISTORY (last ${MAX_STEPS} steps) ---`,
		'  [app note=…] = an editor entry, [app grid] = the grid, [ROOT …] = the exit guard.',
		'  A Back press shows as LANDED with no back() just before it.',
	];
	for (const step of steps) lines.push(`  ${String(step.at).padStart(7)}ms  ${step.label}`);
	lines.push(`  now on ${describeHistoryEntry(window.history.state)}  len=${window.history.length}`);
	lines.push('');
	return lines;
}
