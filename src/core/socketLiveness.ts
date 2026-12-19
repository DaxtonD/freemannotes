/**
 * Is this WebSocket still connected to anything?
 *
 * A phone that has been in the background, or has moved from wifi to mobile data, can be left with
 * a socket that still says it's open while nothing will ever arrive on it: the other end is gone
 * and nobody told the browser. Pages can't see the protocol's own pings, so the only way to know is
 * to say something and see if anything comes back.
 *
 * The wait is the one the server gives us for the same question (WS_PONG_TIMEOUT_MS in server.js).
 * If it's ever too short, on a very slow link, a working socket gets replaced by a new one, which
 * costs a handshake and loses nothing.
 */
export const SOCKET_ANSWER_TIMEOUT_MS = 10_000;

export type SocketLiveness = {
	/** Say something; `onDead` runs if nothing at all has arrived by the time it's up. Asking again while waiting changes nothing. */
	ask: (send: () => void) => void;
	/** Something arrived, whatever it was: it's alive. */
	heard: () => void;
	stop: () => void;
};

export function createSocketLiveness(options: { onDead: () => void; timeoutMs?: number }): SocketLiveness {
	let timer: ReturnType<typeof setTimeout> | null = null;
	const stop = (): void => {
		if (timer !== null) clearTimeout(timer);
		timer = null;
	};
	return {
		ask: (send) => {
			if (timer !== null) return;
			timer = setTimeout(() => {
				timer = null;
				options.onDead();
			}, options.timeoutMs ?? SOCKET_ANSWER_TIMEOUT_MS);
			try {
				send();
			} catch {
				// Can't even send: no need to wait for an answer.
				stop();
				options.onDead();
			}
		},
		heard: stop,
		stop,
	};
}
