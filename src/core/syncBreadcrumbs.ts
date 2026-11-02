/**
 * A tiny always-on forensic trail for the sync layer.
 *
 * This exists because of a real incident nobody could explain after the fact. A phone on a
 * terrible connection kept local checklist edits perfectly, never sent them, showed a
 * reassuring "connecting" animation for hours, and only recovered when the app was force-
 * closed. By the time anyone looked, every instrument that could have named the cause had
 * rolled over: `?syncDiag=1`'s lifecycle log keeps 60 events, its sampler covers ten
 * minutes, and both the debug log and the diagnostics are off unless somebody switched them
 * on BEFORE the bug struck. For a fault that shows up once a month in a warehouse, that is
 * the wrong bet.
 *
 * So this is deliberately different on three counts:
 *
 * 1. **Always on.** No flag. A fault you cannot summon has to record itself.
 * 2. **Only state TRANSITIONS.** Sync being switched on or off is already idempotent and
 *    rare; a marker being set or cleared only fires on a real change. Nothing here runs per
 *    keystroke, per update or per render, so "always on" costs essentially nothing.
 * 3. **The decisive facts survive the ring rolling.** The last disable and the last enable
 *    are kept in their own slots, and per-event totals are counters that never roll. Even
 *    after a twelve-hour session the two questions that matter are still answerable: what
 *    switched sync off, and did anything ever switch it back on.
 *
 * Deliberately NOT a timing instrument. It records what happened and in what order, not how
 * long anything took — the point is to name a cause, and the one thing we already know is
 * that reasoning about this subsystem from elapsed time has a bad record here.
 *
 * localStorage rather than sessionStorage, because Android silently kills backgrounded PWA
 * processes and sessionStorage does not survive that; the trail has to outlive the thing it
 * is describing. Capped, wrapped in try/catch, and every read tolerates garbage: losing the
 * trail must never be worse than not having it.
 */

const STORAGE_KEY = 'freemannotes.syncBreadcrumbs.v1';

/** Keep the tail short. These are transitions, so this is a long way back in practice. */
const MAX_EVENTS = 80;

export type SyncBreadcrumb = {
	/** ISO timestamp. For a human reading the trail - never for deciding order. */
	t: string;
	/**
	 * Monotonic sequence number. THIS is what decides order, not `t`.
	 *
	 * Two reasons, and the first was caught by a test rather than by thinking. Transitions can
	 * land in the same millisecond - probeSession disables and re-enables in quick succession -
	 * and comparing identical ISO strings got the verdict exactly backwards. The second is
	 * worse in the field: this runs on a phone that has been asleep for hours, and the clock
	 * can jump when it finally reaches a time server, so elapsed time between two crumbs is
	 * not reliably even positive. A counter has neither problem.
	 */
	n: number;
	/** Event kind, e.g. 'ws-off'. */
	e: string;
	/** Whatever that kind needs to be useful. Kept small. */
	d?: Record<string, unknown>;
};

export type SyncBreadcrumbState = {
	v: 1;
	/** Recent transitions, oldest first. Rolls at MAX_EVENTS. */
	events: SyncBreadcrumb[];
	/** Sticky: the most recent time sync was switched off, whatever the ring has dropped. */
	lastDisable: SyncBreadcrumb | null;
	/** Sticky: the most recent time it was switched back on. Compare timestamps with the above. */
	lastEnable: SyncBreadcrumb | null;
	/** Per-kind totals for the life of the store. Never rolls. */
	counts: Record<string, number>;
	/** Next sequence number to hand out. Never rolls. */
	seq: number;
};

const EMPTY: SyncBreadcrumbState = { v: 1, events: [], lastDisable: null, lastEnable: null, counts: {}, seq: 0 };

function isCrumb(value: unknown): value is SyncBreadcrumb {
	if (!value || typeof value !== 'object') return false;
	const candidate = value as Partial<SyncBreadcrumb>;
	return typeof candidate.t === 'string' && typeof candidate.e === 'string';
}

/** Tolerates a crumb written without a sequence number; order then falls back to position. */
function normaliseCrumb(crumb: SyncBreadcrumb): SyncBreadcrumb {
	return typeof crumb.n === 'number' && Number.isFinite(crumb.n) ? crumb : { ...crumb, n: 0 };
}

function read(): SyncBreadcrumbState {
	if (typeof localStorage === 'undefined') return { ...EMPTY, events: [], counts: {} };
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (!raw) return { ...EMPTY, events: [], counts: {} };
		const parsed = JSON.parse(raw) as Partial<SyncBreadcrumbState> | null;
		if (!parsed || typeof parsed !== 'object') return { ...EMPTY, events: [], counts: {} };
		const counts: Record<string, number> = {};
		if (parsed.counts && typeof parsed.counts === 'object') {
			for (const [key, value] of Object.entries(parsed.counts)) {
				if (typeof value === 'number' && Number.isFinite(value)) counts[key] = value;
			}
		}
		const events = Array.isArray(parsed.events)
			? parsed.events.filter(isCrumb).map(normaliseCrumb).slice(-MAX_EVENTS)
			: [];
		const seq = typeof parsed.seq === 'number' && Number.isFinite(parsed.seq) && parsed.seq >= 0
			? parsed.seq
			: events.reduce((highest, crumb) => Math.max(highest, crumb.n), 0) + 1;
		return {
			v: 1,
			events,
			lastDisable: isCrumb(parsed.lastDisable) ? normaliseCrumb(parsed.lastDisable) : null,
			lastEnable: isCrumb(parsed.lastEnable) ? normaliseCrumb(parsed.lastEnable) : null,
			counts,
			seq,
		};
	} catch {
		return { ...EMPTY, events: [], counts: {} };
	}
}

function write(state: SyncBreadcrumbState): void {
	if (typeof localStorage === 'undefined') return;
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
	} catch {
		// Best effort, and deliberately silent. This is a diagnostic: it must never be the
		// reason something else fails, and a missing trail is merely back to the old status quo.
	}
}

/**
 * Record one sync-layer transition.
 *
 * Call this ONLY for genuine state changes — a disable that actually changed the flag, a
 * marker that actually appeared or disappeared. Calling it on every update would roll the
 * ring before anything interesting reached it, which is the exact failure this module exists
 * to avoid.
 */
export function recordSyncBreadcrumb(event: string, details?: Record<string, unknown>): void {
	const kind = String(event || '').trim();
	if (!kind) return;
	const state = read();
	const crumb: SyncBreadcrumb = { t: new Date().toISOString(), n: state.seq, e: kind };
	if (details && Object.keys(details).length > 0) crumb.d = details;
	const events = [...state.events, crumb].slice(-MAX_EVENTS);
	write({
		v: 1,
		events,
		// The sticky slots are the whole point: after a long session the ring will have
		// dropped the disable that stranded everything, and these two still answer "was it
		// ever turned back on".
		lastDisable: kind === 'ws-off' ? crumb : state.lastDisable,
		lastEnable: kind === 'ws-on' ? crumb : state.lastEnable,
		counts: { ...state.counts, [kind]: (state.counts[kind] ?? 0) + 1 },
		seq: state.seq + 1,
	});
}

export function readSyncBreadcrumbs(): SyncBreadcrumbState {
	return read();
}

export function clearSyncBreadcrumbs(): void {
	if (typeof localStorage === 'undefined') return;
	try {
		localStorage.removeItem(STORAGE_KEY);
	} catch {
		// ignore
	}
}

/**
 * Human-readable dump, for the Preferences button that puts this on the clipboard.
 *
 * Leads with the verdict rather than the raw trail, because the first question is always the
 * same: is sync currently switched off with no enable after it? A reader should not have to
 * diff two timestamps by eye to find that out.
 */
export function formatSyncBreadcrumbs(state: SyncBreadcrumbState = read()): string {
	const lines: string[] = ['Freeman Notes sync breadcrumbs'];
	const { lastDisable, lastEnable } = state;

	if (!lastDisable && !lastEnable) {
		lines.push('verdict : sync was never switched off or on during the life of this store');
	} else {
		const offReason = lastDisable?.d?.reason ?? 'unlabelled';
		// Sequence, never timestamps - see SyncBreadcrumb.n.
		if (lastDisable && (!lastEnable || lastDisable.n >= lastEnable.n)) {
			lines.push(`verdict : SYNC IS OFF and nothing re-enabled it. Last disabled by "${String(offReason)}" at ${lastDisable.t}`);
			lines.push(`          ${lastEnable ? `last enable was earlier, at ${lastEnable.t}` : 'there is no record of it ever being enabled'}`);
		} else if (lastEnable) {
			lines.push(`verdict : sync was last ENABLED at ${lastEnable.t} by "${String(lastEnable.d?.reason ?? 'unlabelled')}"`);
			if (lastDisable) lines.push(`          previous disable was by "${String(offReason)}" at ${lastDisable.t}`);
		}
	}

	const countKeys = Object.keys(state.counts).sort();
	lines.push('');
	lines.push(`totals  : ${countKeys.length === 0 ? '(none)' : countKeys.map((key) => `${key}=${state.counts[key]}`).join('  ')}`);
	lines.push('');
	lines.push(`--- last ${state.events.length} transitions (oldest first) ---`);
	if (state.events.length === 0) {
		lines.push('(nothing recorded)');
	} else {
		for (const crumb of state.events) {
			lines.push(`${crumb.t} [${crumb.e}]${crumb.d ? ` ${JSON.stringify(crumb.d)}` : ''}`);
		}
	}
	return lines.join('\n');
}
