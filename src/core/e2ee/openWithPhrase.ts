// Typing the recovery phrase on a device, whatever it already holds (plan decisions 46 and 53).
//
//   - No keys here: it becomes one of the person's devices (becomeDeviceWithPhrase).
//   - Keys here, but from before a phrase changed elsewhere: it takes the new phrase's key
//     (adoptNewPhrase), then the keys of the workspaces made since.
//   - Keys here and up to date: the words are still checked, then any workspace it lacks is fetched.
//
// The phrase screen used to treat "this device already has keys" as done and say every workspace had
// opened, when one made after a phrase change stayed locked. Now what it says is what happened.

import { adoptWorkspaceKeys, becomeDeviceWithPhrase, type AdoptResult, type BecomeDeviceApi } from './becomeDevice';
import type { KeyStore } from './keyStore';
import { adoptNewPhrase, type RecoveryChangeApi } from './recoveryChange';

export type OpenWithPhraseResult = AdoptResult & {
	/** This device held a key from before a phrase change, and holds the new one now. */
	caughtUp: boolean;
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
	if (!(await args.store.getPerson(args.userId))) {
		const result = await becomeDeviceWithPhrase({
			store: args.store,
			api: args.becomeApi,
			userId: args.userId,
			appDeviceId: args.appDeviceId,
			words: args.words,
			workspaceIds: args.workspaceIds,
			onProgress: args.onProgress,
		});
		return { opened: result.opened, failed: result.failed, caughtUp: false };
	}
	// Throws WrongPhraseError when the words don't open the server's kit; nothing changes then.
	const outcome = await adoptNewPhrase({ store: args.store, api: args.recoveryApi, userId: args.userId, words: args.words, onProgress: args.onProgress });
	const adopted = await adoptWorkspaceKeys({ store: args.store, api: args.becomeApi, userId: args.userId, workspaceIds: args.workspaceIds });
	return { ...adopted, caughtUp: outcome === 'adopted' };
}
