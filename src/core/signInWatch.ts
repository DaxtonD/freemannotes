/**
 * Has this device's sign-in stopped working while the app is open?
 *
 * The server refuses a live connection from a cookie it can't accept before it becomes a WebSocket
 * (server/socketUpgrade.js), and a browser never tells a page why a connection failed: a refused
 * upgrade looks exactly like a server that's restarting or a network that isn't there. Before, the
 * server took the socket and closed it with 1008; the metadata socket just reconnected every two
 * seconds for ever and nobody was told. Either way the app has to ask.
 *
 * So when the metadata socket (open whenever the app is signed in and online) fails without ever
 * opening, ask the server who is signed in here, and only act on the server's own answer:
 *   - "nobody": sign-in screen, through App's probeSession, which says why when the server does.
 *   - "you are": a real network problem or a server coming back. Don't ask again until a socket
 *     has opened, because that's the next time anything can have changed.
 *   - no answer (can't reach it, a proxy's error page, a Cloudflare challenge): ask again at the next
 *     failure. A server restarting with a new signing secret fails the first few tries by being down,
 *     and the one that can be refused comes after, so giving up after one question would miss it.
 * Offline never signs anybody out: no answer is never taken as "nobody".
 *
 * Nothing here is timed. It goes by what happened to sockets, and the only wait is the request's own.
 */

import { saysSignedOut } from './authCache';
import { fetchWithTimeout } from './network';

export type SignInAnswer = 'signed-in' | 'signed-out' | 'no-answer';

export type SignInWatch = {
	/** A socket opened: the sign-in worked just now. */
	opened: () => void;
	/** A socket closed without ever opening. */
	failedBeforeOpen: () => void;
	stop: () => void;
};

export function createSignInWatch(options: {
	ask: () => Promise<SignInAnswer>;
	onSignedOut: () => void;
}): SignInWatch {
	// Bumped by every open, so an answer to a question asked before it can't be acted on after it.
	let generation = 0;
	let answeredGeneration = -1;
	let asking = false;
	let stopped = false;

	return {
		opened: () => {
			generation += 1;
		},
		failedBeforeOpen: () => {
			if (stopped || asking || answeredGeneration === generation) return;
			asking = true;
			const askedIn = generation;
			void options
				.ask()
				.catch((): SignInAnswer => 'no-answer')
				.then((answer) => {
					asking = false;
					// A socket opened meanwhile: the cookie works, whatever this says.
					if (stopped || askedIn !== generation || answer === 'no-answer') return;
					answeredGeneration = askedIn;
					if (answer === 'signed-out') options.onSignedOut();
				});
		},
		stop: () => {
			stopped = true;
		},
	};
}

/**
 * Long enough for a slow phone; the same the app's own sign-in check at start gives this request.
 * Too short only means "no answer", and that is asked again at the next refused connection.
 */
const SIGN_IN_QUESTION_TIMEOUT_MS = 8000;

/** GET /api/auth/me, boiled down to the server's answer, if it gave one. */
export async function askWhoIsSignedIn(deviceId: string): Promise<SignInAnswer> {
	try {
		const res = await fetchWithTimeout(`/api/auth/me?deviceId=${encodeURIComponent(deviceId)}`, {
			credentials: 'include',
			timeoutMs: SIGN_IN_QUESTION_TIMEOUT_MS,
			requestName: 'sign-in-watch',
		});
		const contentType = String(res.headers.get('content-type') || '').toLowerCase();
		let userId: string | null = null;
		if (res.ok && contentType.includes('application/json')) {
			const body = (await res.json().catch(() => undefined)) as { user?: { id?: unknown } | null } | undefined;
			// JSON that doesn't parse isn't the server saying anything.
			if (body === undefined || body === null || typeof body !== 'object') return 'no-answer';
			userId = body.user && body.user.id ? String(body.user.id) : null;
			if (userId) return 'signed-in';
		}
		return saysSignedOut({ status: res.status, contentType, userId }) ? 'signed-out' : 'no-answer';
	} catch {
		return 'no-answer';
	}
}
