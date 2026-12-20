// Fetching for long jobs that somebody is waiting on (an import, an export), where the right answer
// to a dropped connection is to wait and carry on rather than to give up.

const ATTEMPTS = 4;

export class RequestError extends Error {
	constructor(readonly status: number, message?: string) {
		super(message || `Request failed (${status})`);
		this.name = 'RequestError';
	}
}

const isOffline = (): boolean => typeof navigator !== 'undefined' && navigator.onLine === false;

/** Resolves when the device says it has a connection again. Straight away if it never lost it. */
function backOnline(signal?: AbortSignal): Promise<void> {
	if (!isOffline() || typeof window === 'undefined') return Promise.resolve();
	return new Promise((resolve, reject) => {
		const finish = (settle: () => void): void => {
			window.removeEventListener('online', onOnline);
			signal?.removeEventListener('abort', onAbort);
			settle();
		};
		const onOnline = (): void => finish(resolve);
		const onAbort = (): void => finish(() => reject(new DOMException('Stopped', 'AbortError')));
		window.addEventListener('online', onOnline);
		signal?.addEventListener('abort', onAbort);
	});
}

/**
 * Fetch something and read all of it, trying again if the connection drops part way. Only for
 * requests that are safe to send twice.
 *
 * There's deliberately no timeout: a 90 MB set of plans on two bars of signal takes as long as it
 * takes, and any number picked here would be wrong for somebody. The browser reports a dead
 * connection by itself, and the person watching can stop it. A clear "no" from the server (403, 404)
 * isn't retried, because asking again won't change it.
 */
export async function fetchPatiently<T>(url: string, init: RequestInit, read: (response: Response) => Promise<T>): Promise<T> {
	for (let attempt = 1; ; attempt += 1) {
		try {
			await backOnline(init.signal ?? undefined);
			const response = await fetch(url, { credentials: 'include', ...init });
			if (!response.ok) {
				const body = await response.json().catch(() => null) as { error?: unknown } | null;
				throw new RequestError(response.status, typeof body?.error === 'string' ? body.error : undefined);
			}
			return await read(response);
		} catch (error) {
			const refused = error instanceof RequestError && error.status < 500 && error.status !== 429;
			if (init.signal?.aborted || refused || attempt >= ATTEMPTS) throw error;
			await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** (attempt - 1)));
		}
	}
}

export function postPatiently<T>(url: string, body: unknown, signal?: AbortSignal): Promise<T> {
	return fetchPatiently(url, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body),
		signal,
	}, (response) => response.json() as Promise<T>);
}
