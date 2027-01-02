import { getPushWorksOn } from './instanceConfig';
import {
	getNotificationPermission,
	getPlatform,
	isIosInstalled,
	isPushSupported,
	type PushPermissionState,
} from './pushManager';
import { encryptionAskedAboutPush as encryptionAskedAboutPushHere, readPushHere } from './pushHereMemory';

export { encryptionAskedAboutPush, markEncryptionAskedAboutPush, readPushHere, rememberPushHere } from './pushHereMemory';

// Whether notifications are on on this device, as far as the device itself knows, and what
// encryption's "turn on notifications" card should say (encrypted-workspaces-plan.md decision 65,
// canvas board 16). Decided synchronously, from the device alone, before the card draws: the
// browser's permission, the server's config as last cached (instanceConfig.ts), and what this device
// remembers doing (pushHereMemory.ts). So the card is there from the first frame or not at all,
// offline included, and never arrives late to push the buttons under it down.
//
// What the device remembers is whether it last subscribed or unsubscribed (pushManager.ts writes it,
// and Preferences > Notifications corrects it from the server whenever it loads). A device that
// allowed notifications before this was kept counts as on: better to miss one prompt than to nag
// someone whose notifications already work.

/**
 * hidden: already on, or the server doesn't push to this kind of device, or this browser can't.
 * offer: off, and Turn on would work. blocked: the browser was told Block before and the app can't
 * ask again. home-screen: an iPhone or iPad in Safari, where push only works from the Home Screen.
 */
export type PushOffer = 'hidden' | 'offer' | 'blocked' | 'home-screen';

export type PushFacts = {
	/** The server pushes to this kind of device; null while it has never said. */
	pushWorks: boolean | null;
	supported: boolean;
	ios: boolean;
	iosInstalled: boolean;
	permission: PushPermissionState;
	/** What this device remembers doing; null when it never has. */
	rememberedOn: boolean | null;
};

export function pushOfferFor(facts: PushFacts): PushOffer {
	if (facts.pushWorks !== true) return 'hidden';
	if (facts.ios && !facts.iosInstalled) return 'home-screen';
	if (!facts.supported || facts.permission === 'unsupported') return 'hidden';
	if (facts.permission === 'denied') return 'blocked';
	if (facts.permission === 'granted' && facts.rememberedOn !== false) return 'hidden';
	return 'offer';
}

export function readPushFacts(deviceId: string): PushFacts {
	const platform = getPlatform();
	return {
		pushWorks: getPushWorksOn(platform),
		supported: isPushSupported(),
		ios: platform === 'IOS',
		iosInstalled: isIosInstalled(),
		permission: getNotificationPermission(),
		rememberedOn: deviceId ? readPushHere(deviceId) : null,
	};
}

/** What the card should say on this device, right now. */
export function pushOfferHere(deviceId: string): PushOffer {
	return pushOfferFor(readPushFacts(deviceId));
}

/** Whether a flow's end should ask (a screen that exists only for the card, like "Family is ready"). */
export function shouldAskAboutPushInFlow(deviceId: string): boolean {
	return !encryptionAskedAboutPushHere(deviceId) && pushOfferHere(deviceId) !== 'hidden';
}
