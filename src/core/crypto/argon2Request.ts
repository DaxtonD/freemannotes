// What the Argon2id worker does with one request (argon2.worker.ts is only the wiring). Kept apart
// from the worker so tests can run it in Node and check it gives the same key as the main thread.
//
// In a worker nothing else is waiting on this thread, so it runs straight through (the sync
// version, faster than yielding every 10 ms), and the browser keeps the page moving meanwhile.

import { argon2id } from '@noble/hashes/argon2.js';
import type { Bytes } from './bytes';

export type Argon2Request = {
	id: number;
	password: Uint8Array;
	salt: Uint8Array;
	t: number;
	m: number;
	p: number;
	dkLen: number;
	personalization: Uint8Array;
	maxmem: number;
};

export type Argon2Reply =
	| { id: number; progress: number }
	| { id: number; key: Bytes }
	| { id: number; error: string };

/** Runs one request. Progress goes out in whole-percent steps: about 100 messages, not 10,000. */
export function runArgon2Request(request: Argon2Request, post: (reply: Argon2Reply) => void): void {
	let lastPercent = -1;
	try {
		const key = argon2id(request.password, request.salt, {
			t: request.t,
			m: request.m,
			p: request.p,
			dkLen: request.dkLen,
			personalization: request.personalization,
			maxmem: request.maxmem,
			onProgress: (fraction: number) => {
				const percent = Math.floor(fraction * 100);
				if (percent <= lastPercent) return;
				lastPercent = percent;
				post({ id: request.id, progress: fraction });
			},
		});
		post({ id: request.id, key });
	} catch (error) {
		post({ id: request.id, error: error instanceof Error ? error.message : String(error) });
	} finally {
		// This copy of the passphrase is the worker's: gone as soon as it's used.
		request.password.fill(0);
	}
}
