// Typing the recovery phrase on a device, whatever it already holds (plan decisions 46 and 53).
//
//   - No keys here: it becomes one of the person's devices (becomeDeviceWithPhrase).
//   - Keys it made itself offline, which lost to another device's (an unconfirmed setup): the same,
//     and the workspaces made under them come along (becomeDevice.ts).
//   - Keys here, but from before a phrase changed elsewhere: it takes the new phrase's key
//     (adoptNewPhrase), then the keys of the workspaces made since.
//   - Keys here and up to date: the words are still checked, then any workspace it lacks is fetched.
//
// The phrase screen used to treat "this device already has keys" as done and say every workspace had
// opened, when one made after a phrase change stayed locked. Now what it says is what happened.

import { AlreadyHasKeysError, adoptWorkspaceKeys, becomeDeviceWithPhrase, type AdoptResult, type BecomeDeviceApi } from './becomeDevice';
import type { KeyStore } from './keyStore';
import { adoptNewPhrase, type RecoveryChangeApi } from './recoveryChange';

export type OpenWithPhraseResult = AdoptResult & {
	/** This device held a key from before a phrase change, and holds the new one now. */
	caughtUp: boolean;
	/** Workspaces made here under keys that lost to another device's, now under the real ones. */
	carriedOver: string[];
};

export async function openWithPhrase(args: {
	store: KeyStore;
	becomeApi: BecomeDeviceApi;
	recoveryApi: RecoveryChangeApi;
	userId: string;
	appDeviceId: string;
	words: readonly string[];
	workspaceIds: readonly string[];
	onProgress?: (fraction: number) => void;
}): Promise<OpenWithPhraseResult> {
	const existing = await args.store.getPerson(args.userId);
	if (!existing || existing.pendingSetup) {
		try {
			const result = await becomeDeviceWithPhrase({
				store: args.store,
				api: args.becomeApi,
				userId: args.userId,
				appDeviceId: args.appDeviceId,
				words: args.words,
				workspaceIds: args.workspaceIds,
				onProgress: args.onProgress,
			});
			return { opened: result.opened, failed: result.failed, caughtUp: false, carriedOver: result.carriedOver };
		} catch (error) {
			// An unconfirmed setup the server does hold (its answer got lost): a device with keys after all.
			if (!(existing && error instanceof AlreadyHasKeysError)) throw error;
		}
	}
	// Throws WrongPhraseError when the words don't open the server's kit; nothing changes then.
	const outcome = await adoptNewPhrase({ store: args.store, api: args.recoveryApi, userId: args.userId, words: args.words, onProgress: args.onProgress });
	const adopted = await adoptWorkspaceKeys({ store: args.store, api: args.becomeApi, userId: args.userId, workspaceIds: args.workspaceIds });
	return { ...adopted, caughtUp: outcome === 'adopted', carriedOver: [] };
}
