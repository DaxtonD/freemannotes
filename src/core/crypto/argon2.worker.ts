// The Argon2id worker: one request per worker (argon2OffThread.ts makes one for each and ends it
// after), so its 64 MiB goes back to the phone the moment the key is made.

import { runArgon2Request, type Argon2Reply, type Argon2Request } from './argon2Request';

const scope = self as unknown as { onmessage: ((event: MessageEvent<Argon2Request>) => void) | null; postMessage(message: Argon2Reply): void };

scope.onmessage = (event) => {
	runArgon2Request(event.data, (reply) => scope.postMessage(reply));
};
