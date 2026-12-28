// ─────────────────────────────────────────────────────────────────────────────
// After the server refuses this device's copy of a list.
//
// The server refuses a list that holds another workspace's entries (server/registryCrossover.js);
// DocumentManager then throws the local copy away (discardRefusedList). A list the screen is
// showing is held by too many components to swap under them, so the page reloads, once, and the
// next start explains why in one line instead of leaving someone to wonder.
//
// Once per list per browser session: if the same list were refused again straight after, another
// reload would only loop. The app keeps working without that list syncing until it next starts,
// and the server log says which device and which list.
// ─────────────────────────────────────────────────────────────────────────────

const RELOADED_KEY = 'freemannotes.listRefusedReloaded.v1';
const NOTICE_KEY = 'freemannotes.listRefusedNotice.v1';

type SessionStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function defaultStore(): SessionStore | null {
	try {
		return typeof sessionStorage === 'undefined' ? null : sessionStorage;
	} catch {
		return null;
	}
}

/**
 * Reload for a refused list on screen, unless this session already reloaded for it. True if it
 * reloaded. A list of a workspace not on screen needs nothing: it is fetched fresh when next opened.
 */
export function reloadOnceForRefusedList(
	refused: { roomName: string; activeWorkspace: boolean },
	deps: { store?: SessionStore | null; reload?: () => void } = {}
): boolean {
	if (!refused.activeWorkspace) return false;
	const store = deps.store === undefined ? defaultStore() : deps.store;
	if (!store) return false;
	try {
		const raw = store.getItem(RELOADED_KEY);
		const done: unknown = raw ? JSON.parse(raw) : [];
		const rooms = Array.isArray(done) ? done.filter((item): item is string => typeof item === 'string') : [];
		if (rooms.includes(refused.roomName)) return false;
		store.setItem(RELOADED_KEY, JSON.stringify([...rooms, refused.roomName]));
		store.setItem(NOTICE_KEY, '1');
	} catch {
		// Can't remember that it reloaded, so it doesn't: a reload it can't count could loop.
		return false;
	}
	(deps.reload ?? (() => window.location.reload()))();
	return true;
}

/** True once after such a reload, so the app can say what happened. */
export function takeListRefusedNotice(store: SessionStore | null = defaultStore()): boolean {
	if (!store) return false;
	try {
		if (store.getItem(NOTICE_KEY) !== '1') return false;
		store.removeItem(NOTICE_KEY);
		return true;
	} catch {
		return false;
	}
}
