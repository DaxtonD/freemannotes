// Argon2id in a worker (encrypted-workspaces-plan.md phase 5), so making or typing a recovery phrase
// doesn't freeze the page for the second or two a phone takes over 64 MiB. main.tsx registers this
// with recovery.ts's setPassphraseKdfRunner; tests and Node never do, and run it in their own thread.
//
// One worker per derivation, ended as soon as the key is back: it's done a handful of times a year
// per person, and ending it hands the 64 MiB straight back to the phone. A worker that can't load
// (an old browser, a blocked script) does no harm: this thread does the work instead, as before.
// The passphrase goes to the worker as a copy (structured clone, nothing transferred), and the
// worker wipes its copy after use.

import { CryptoFormatError } from './errors';
import { runPassphraseKdfHere, type PassphraseKdfRunner } from './recovery';
import type { Argon2Reply } from './argon2Request';

/** The parts of a Worker this uses, so tests can hand it a stand-in. */
export type WorkerLike = {
	postMessage(message: unknown): void;
	terminate(): void;
	onmessage: ((event: MessageEvent) => void) | null;
	onerror: ((event: ErrorEvent) => void) | null;
};

export function createWorkerKdfRunner(makeWorker: () => WorkerLike, fallback: PassphraseKdfRunner = runPassphraseKdfHere): PassphraseKdfRunner {
	let nextId = 1;
	return (input, onProgress) => {
		let worker: WorkerLike;
		try {
			worker = makeWorker();
		} catch {
			return fallback(input, onProgress);
		}
		const id = nextId++;
		return new Promise((resolve, reject) => {
			let settled = false;
			const finish = () => {
				settled = true;
				worker.onmessage = null;
				worker.onerror = null;
				worker.terminate();
			};
			worker.onmessage = (event) => {
				const reply = event.data as Argon2Reply | null;
				if (settled || !reply || reply.id !== id) return;
				if ('progress' in reply) {
					onProgress?.(reply.progress);
					return;
				}
				finish();
				if ('key' in reply && reply.key instanceof Uint8Array) resolve(reply.key);
				else reject(new CryptoFormatError(`recovery: ${'error' in reply ? reply.error : 'no key from the worker'}`));
			};
			// Fires when the worker's script couldn't load or run at all: this thread takes over.
			worker.onerror = () => {
				if (settled) return;
				finish();
				fallback(input, onProgress).then(resolve, reject);
			};
			worker.postMessage({ id, ...input });
		});
	};
}
