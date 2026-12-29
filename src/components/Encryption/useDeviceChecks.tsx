import React from 'react';
import { BackButtonTargetProvider, useBackButtonLayer } from '../../core/backButtonLayer';
import { DEVICE_CHECK_HISTORY_KEY } from '../../core/overlayHistory';
import { describeDevice } from '../../core/e2ee/deviceNames';
import { announceKeysChanged, onKeysChanged, useKeysHere } from '../../core/e2ee/keysHere';
import { createBecomeDeviceApi, createRecoveryChangeApi, listOwnKeyDevices, listPairingRequests, readOwnDevices, type PairingRequest } from '../../core/e2ee/pairingApi';
import { readThisDeviceStanding } from '../../core/e2ee/deviceRemoval';
import { pickUpRecoveryDelivery } from '../../core/e2ee/recoveryChange';
import { APP_LOCK_OFF, onAppLockChanged, readCachedAppLock, rememberThisDevicePasskey, verifyFingerprintWithSecret } from '../../core/appLock';
import { AlreadyHasKeysError, hasSupersededSetupHere } from '../../core/e2ee/becomeDevice';
import { deviceKeyStore } from '../../core/e2ee/keyStore';
import { readPendingWorkspaceMutations } from '../../core/workspaceMetadataStore';
import { becomeDeviceWithPasskey } from '../../core/e2ee/passkeyCopy';
import { onPasskeyCopiesChanged, passkeyCopyApiFor, readCachedPasskeyCopies, refreshPasskeyCopies, type KnownPasskeyCopies } from '../../core/e2ee/passkeyCopiesHere';
import { removeEncryptionKeysHere } from '../../core/e2ee/workspaceKeys';
import { AnswerDeviceRequest } from './AnswerDeviceRequest';
import { chooseFingerprintWay, type FingerprintWay, type KeyHoldingDevice } from './EncryptedWorkspaceLocked';
import { SetUpThisDevice } from './SetUpThisDevice';
import { FindOldPhrase } from './FindOldPhrase';
import { DeleteLockedWorkspace } from './DeleteLockedWorkspace';
import { onLockedWorkspacesChanged, readLockedWorkspaces, refreshLockedWorkspaces, type KnownLocked } from '../../core/e2ee/lockedWorkspacesHere';
import { PAIRING_NEWS_EVENT } from './deviceCheckShared';

// Checks between two of your devices, as App sees them: whether this device holds your keys, the
// requests from your other devices waiting in the bell (only a device with the keys can answer one,
// so only it lists them), and the two dialogs. Kept here so App.tsx gains a hook call and a few
// props, not another few hundred lines.

type Args = {
	t: (key: string) => string;
	userId: string | null;
	appDeviceId: string;
	online: boolean;
	encryptedWorkspaces: ReadonlyArray<{ id: string; name: string }>;
	/** The workspace on screen, when it's encrypted: the locked panel needs who could send its keys. */
	lockedWorkspaceOpen: boolean;
	/** That workspace's id, to tell whether this device holds its key. */
	encryptedWorkspaceOnScreen: string | null;
	/** Keys arrived on this device: rooms waiting for a key get another go. */
	onKeysArrived: () => void;
	onOpenWorkspace: (workspaceId: string) => void;
	onSignOutOthers: () => Promise<boolean>;
	/** Opens the account window (Change password lives there). */
	onOpenAccount: () => void;
	/**
	 * The fingerprint set this device up over keys it had made offline, and brought the workspaces made
	 * under them along (the other two ways say so on their own done screen).
	 */
	onCarriedOver: (workspaceIds: string[]) => void;
	/** A locked workspace deleted from its panel: before the request, and once it's gone (as the Workspaces window calls them). */
	onBeforeWorkspaceDelete: (workspaceId: string) => void;
	onWorkspaceDeleted: (workspaceId: string, nextActiveWorkspaceId: string | null) => void;
};

type Dialog =
	| { kind: 'set-up'; startWith: 'device' | 'phrase'; cameFrom: { id: string; name: string } | null }
	| { kind: 'answer'; request: PairingRequest }
	| { kind: 'old-phrase'; cameFrom: { id: string; name: string } | null }
	| { kind: 'delete-locked'; workspaceId: string; name: string }
	| null;

/** A workspace Start over locked, as its panel needs it. */
export type ArchivedHere = {
	archivedAt: string;
	/**
	 * Encryption was set up afresh since, and this device isn't one of the new keys' devices: the old
	 * phrase can't move anything into keys it doesn't hold, so it's set up first.
	 */
	needsSetUpFirst: boolean;
};

export function useDeviceChecks(args: Args) {
	const keysHere = useKeysHere(args.userId);
	const [requests, setRequests] = React.useState<PairingRequest[]>([]);
	const [devices, setDevices] = React.useState<KeyHoldingDevice[] | null>(null);
	const [dialog, setDialog] = React.useState<Dialog>(null);
	const argsRef = React.useRef(args);
	argsRef.current = args;

	// Keys this device made itself offline, for a first encrypted workspace, that lost to another device's
	// (workspaceKeys.ts isSupersededSetup): it holds keys, but not the person's. The names are the
	// workspaces made under them, waiting to be sent; null when that isn't so (or isn't known yet).
	const [superseded, setSuperseded] = React.useState<string[] | null>(null);
	React.useEffect(() => setSuperseded(null), [args.userId]);

	// A device holding keys that aren't the person's must not answer another device's request: what it
	// would hand over isn't theirs (the other device would refuse it, but it shouldn't be offered).
	const canAnswer = Boolean(args.userId) && keysHere === true && superseded === null;
	const refreshRequests = React.useCallback(() => {
		if (!canAnswer) return;
		void listPairingRequests().then(setRequests, () => undefined);
	}, [canAnswer]);

	React.useEffect(() => {
		if (!canAnswer) {
			setRequests([]);
			return;
		}
		refreshRequests();
		const onVisible = () => { if (document.visibilityState === 'visible') refreshRequests(); };
		window.addEventListener(PAIRING_NEWS_EVENT, refreshRequests);
		window.addEventListener('online', refreshRequests);
		document.addEventListener('visibilitychange', onVisible);
		return () => {
			window.removeEventListener(PAIRING_NEWS_EVENT, refreshRequests);
			window.removeEventListener('online', refreshRequests);
			document.removeEventListener('visibilitychange', onVisible);
		};
	}, [canAnswer, refreshRequests]);

	// Removed on another device (Preferences > Encryption, decision 49a): this device lets its keys go.
	// Only for a removal signed by the person's identity, checked against the identity this device
	// holds (decision 55): a removal the server reports without one leaves the keys where they are and
	// raises `unsignedRemoval`, because the only ways to get there are a tampered server or database.
	// A device the server doesn't know yet (set up offline, not sent) keeps them too. Asked on start
	// and whenever a check's nudge arrives, which removing a device sends. A device still in good
	// standing then picks up a new recovery phrase's key if one was made elsewhere (decision 53).
	const [recoveryOutOfDate, setRecoveryOutOfDate] = React.useState(false);
	const [unsignedRemoval, setUnsignedRemoval] = React.useState(false);
	React.useEffect(() => {
		const userId = args.userId;
		if (!userId || keysHere !== true) setSuperseded(null);
		if (!userId || keysHere !== true || !args.online) return;
		let alive = true;
		const check = async () => {
			// Its own keys, which lost: none of the checks below mean anything for them. Set up again, it
			// carries over what was made under them, and this asks again on the keys' announcement.
			const lost = await hasSupersededSetupHere({ store: deviceKeyStore(), api: createBecomeDeviceApi(), userId }).catch(() => false);
			if (!alive) return;
			if (lost) {
				const queued = await readPendingWorkspaceMutations(userId, argsRef.current.appDeviceId).catch(() => []);
				if (!alive) return;
				setSuperseded(queued.filter((mutation) => mutation.kind === 'create' && mutation.encrypted).map((mutation) => mutation.workspaceName || ''));
				return;
			}
			setSuperseded(null);
			const standing = await readThisDeviceStanding({ store: deviceKeyStore(), userId, listDevices: readOwnDevices }).catch(() => 'unknown' as const);
			if (!alive) return;
			setUnsignedRemoval(standing === 'removed-unsigned');
			if (standing === 'removed-unsigned') {
				console.warn('[e2ee] the server says this device was removed, but no device of yours signed that: keeping the keys');
				return;
			}
			if (standing === 'live') {
				const picked = await pickUpRecoveryDelivery({ store: deviceKeyStore(), api: createRecoveryChangeApi(), userId }).catch((error) => {
					console.warn('[e2ee] could not check for a newer recovery key', error);
					return null;
				});
				if (alive && picked) setRecoveryOutOfDate(picked === 'no-delivery');
				return;
			}
			if (standing !== 'removed') return;
			await removeEncryptionKeysHere(deviceKeyStore(), userId).catch((error) => console.warn('[e2ee] could not drop the keys of a removed device', error));
			announceKeysChanged();
		};
		void check();
		const onNews = () => void check();
		window.addEventListener(PAIRING_NEWS_EVENT, onNews);
		// The new phrase typed here (or keys arriving any other way) may have brought it up to date.
		const stopKeys = onKeysChanged(onNews);
		return () => {
			alive = false;
			window.removeEventListener(PAIRING_NEWS_EVENT, onNews);
			stopKeys();
		};
	}, [args.userId, args.online, keysHere]);

	// A device with keys that missed a new phrase can't open a workspace made since (its recovery copy
	// is under the new key): the panel shows for it, saying why (canvas board 9, option A). Whether this
	// device holds the key of the encrypted workspace on screen, asked again whenever keys arrive.
	const [screenWorkspaceOpensHere, setScreenWorkspaceOpensHere] = React.useState<boolean | null>(null);
	React.useEffect(() => {
		const userId = args.userId;
		const workspaceId = args.encryptedWorkspaceOnScreen;
		setScreenWorkspaceOpensHere(null);
		if (!userId || !workspaceId || keysHere !== true) return;
		let alive = true;
		const read = () => {
			void deviceKeyStore().getWorkspaceKeys(userId, workspaceId).then(
				(rows) => { if (alive) setScreenWorkspaceOpensHere(rows.length > 0); },
				() => { if (alive) setScreenWorkspaceOpensHere(null); },
			);
		};
		read();
		const stop = onKeysChanged(read);
		return () => {
			alive = false;
			stop();
		};
	}, [args.userId, args.encryptedWorkspaceOnScreen, keysHere]);

	// No keys of the person's here: none at all, or only this device's own that lost.
	const needsSetUp = keysHere === false || superseded !== null;

	// Workspaces Start over locked (plan decision 63): what this device last heard shows at once and
	// offline; the server is asked on start, back online, and on every check's nudge (Start over and
	// opening the archive send one). Only for someone with encrypted workspaces.
	const [locked, setLocked] = React.useState<KnownLocked | null>(() => (args.userId ? readLockedWorkspaces(args.userId) : null));
	React.useEffect(() => {
		const userId = args.userId;
		setLocked(userId ? readLockedWorkspaces(userId) : null);
		if (!userId) return undefined;
		return onLockedWorkspacesChanged((changed) => { if (changed === userId) setLocked(readLockedWorkspaces(userId)); });
	}, [args.userId]);
	const hasEncrypted = args.encryptedWorkspaces.length > 0;
	React.useEffect(() => {
		const userId = args.userId;
		if (!userId || !args.online || !hasEncrypted) return undefined;
		const ask = () => void refreshLockedWorkspaces(userId).catch(() => undefined);
		ask();
		window.addEventListener(PAIRING_NEWS_EVENT, ask);
		return () => window.removeEventListener(PAIRING_NEWS_EVENT, ask);
	}, [args.userId, args.online, hasEncrypted]);
	const lockedRef = React.useRef(locked);
	lockedRef.current = locked;
	// The workspaces a set-up opens: not the locked ones, whose copies are under the archived keys.
	const unlockedWorkspaceIds = React.useCallback(
		() => argsRef.current.encryptedWorkspaces.map((workspace) => workspace.id).filter((id) => !lockedRef.current?.workspaces[id.toLowerCase()]),
		[],
	);
	const screenLocked = args.encryptedWorkspaceOnScreen ? locked?.workspaces[args.encryptedWorkspaceOnScreen.toLowerCase()] ?? null : null;
	// Not known yet whether this device holds keys counts as not: the button waits greyed rather than
	// being pressed and then refusing.
	const archivedHere: ArchivedHere | null = screenLocked
		? { archivedAt: screenLocked.archivedAt, needsSetUpFirst: Boolean(locked?.currentIdentity) && (keysHere !== true || superseded !== null) }
		: null;

	// Who could send the keys, for the locked panel's line. Asked when it shows and when back online.
	const wantDevices = Boolean(args.userId) && needsSetUp && args.lockedWorkspaceOpen && args.online;
	React.useEffect(() => {
		if (!wantDevices) return;
		let alive = true;
		void listOwnKeyDevices().then(
			(rows) => { if (alive) setDevices(rows.map((row) => ({ name: describeDevice(row.appDeviceId), createdAt: row.createdAt }))); },
			() => { if (alive) setDevices(null); },
		);
		return () => { alive = false; };
	}, [wantDevices]);

	// "Unlock with fingerprint" (L3, canvas board 6): which of this person's passkeys have a copy of the
	// keys. What this device last heard shows at once; the server is asked whenever the panel shows
	// online, and its answer wins.
	const [copies, setCopies] = React.useState<KnownPasskeyCopies | null>(() => (args.userId ? readCachedPasskeyCopies(args.userId) : null));
	const [copiesAsked, setCopiesAsked] = React.useState<'no' | 'asking' | 'answered' | 'failed'>('no');
	const [lockSettings, setLockSettings] = React.useState(() => (args.userId ? readCachedAppLock(args.userId) : null));
	const [fingerprintPhase, setFingerprintPhase] = React.useState<'idle' | 'asking' | 'opening' | 'failed'>('idle');
	React.useEffect(() => {
		const userId = args.userId;
		setCopies(userId ? readCachedPasskeyCopies(userId) : null);
		setLockSettings(userId ? readCachedAppLock(userId) : null);
		if (!userId) return undefined;
		const offCopies = onPasskeyCopiesChanged((changed) => { if (changed === userId) setCopies(readCachedPasskeyCopies(userId)); });
		const offLock = onAppLockChanged((changed) => { if (changed === userId) setLockSettings(readCachedAppLock(userId)); });
		return () => {
			offCopies();
			offLock();
		};
	}, [args.userId]);
	const wantCopies = Boolean(args.userId) && needsSetUp && args.lockedWorkspaceOpen && args.online;
	React.useEffect(() => {
		const userId = args.userId;
		if (!wantCopies || !userId) return;
		let alive = true;
		setCopiesAsked('asking');
		// The answer lands in the cache, whose event sets `copies`.
		void refreshPasskeyCopies(userId).then(
			() => { if (alive) setCopiesAsked('answered'); },
			() => { if (alive) setCopiesAsked('failed'); },
		);
		return () => { alive = false; };
	}, [wantCopies, args.userId]);

	const passkeys = lockSettings?.passkeys ?? [];
	const copiedIds = copies && copies.generation !== null ? copies.credentialIds : [];
	const fingerprint: FingerprintWay = chooseFingerprintWay({
		copies,
		askFailed: copiesAsked === 'failed',
		online: args.online,
		passkeys,
		phase: fingerprintPhase,
		unnamed: args.t('appLock.deviceOther'),
	});

	// One tap and one touch: the passkey that answers opens its copy, and this becomes one of the
	// person's devices, exactly as with the phrase. Nothing is awaited before the browser's prompt.
	const unlockWithFingerprint = React.useCallback(() => {
		const userId = argsRef.current.userId;
		if (!userId || copiedIds.length === 0) return;
		const transportsOf = new Map(passkeys.map((passkey) => [passkey.credentialId, passkey.transports]));
		setFingerprintPhase('asking');
		void verifyFingerprintWithSecret(copiedIds.map((credentialId) => ({ credentialId, transports: transportsOf.get(credentialId) ?? [] }))).then(async (answer) => {
			if (!answer) {
				setFingerprintPhase('failed');
				return;
			}
			rememberThisDevicePasskey(userId, answer.credentialId);
			const secret = answer.prfSecret;
			if (!secret) {
				// The passkey answered but can't give its secret here (its password manager can't, on this device).
				setFingerprintPhase('failed');
				return;
			}
			setFingerprintPhase('opening');
			try {
				const result = await becomeDeviceWithPasskey({
					store: deviceKeyStore(),
					api: { ...createBecomeDeviceApi(), ...passkeyCopyApiFor(userId) },
					userId,
					appDeviceId: argsRef.current.appDeviceId,
					credentialId: answer.credentialId,
					prfSecret: secret,
					workspaceIds: unlockedWorkspaceIds(),
				});
				setFingerprintPhase('idle');
				announceKeysChanged();
				argsRef.current.onKeysArrived();
				if (result.carriedOver.length > 0) argsRef.current.onCarriedOver(result.carriedOver);
			} catch (error) {
				if (error instanceof AlreadyHasKeysError) {
					setFingerprintPhase('idle');
					announceKeysChanged();
					argsRef.current.onKeysArrived();
					return;
				}
				console.warn('[e2ee] unlocking with the fingerprint failed', error);
				setFingerprintPhase('failed');
				// A copy gone since (a new phrase, the passkey removed) takes the button away.
				void refreshPasskeyCopies(userId).catch(() => undefined);
			} finally {
				secret.fill(0);
			}
		});
	}, [copiedIds, passkeys, unlockedWorkspaceIds]);

	const now = Date.now();
	const openRequests = requests.filter((request) => Date.parse(request.expiresAt) > now);

	const closeDialog = React.useCallback(() => {
		setDialog(null);
		refreshRequests();
	}, [refreshRequests]);

	// The phone's Back button: one history entry for as long as a dialog is open, whichever screen it
	// shows; each frame says what Back does on it (deviceCheckShared.tsx, core/backButtonLayer.ts).
	// Handing over to another window (the account window, a workspace) steps off the entry first.
	const back = useBackButtonLayer(DEVICE_CHECK_HISTORY_KEY, dialog !== null, closeDialog);
	const leaveThen = back.leaveThen;

	let element: React.ReactNode = null;
	if (dialog?.kind === 'set-up' && args.userId) {
		element = (
			<SetUpThisDevice
				t={args.t}
				userId={args.userId}
				appDeviceId={args.appDeviceId}
				startWith={dialog.startWith}
				workspaceIds={unlockedWorkspaceIds}
				workspaceNames={Object.fromEntries(args.encryptedWorkspaces.map((workspace) => [workspace.id, workspace.name]))}
				cameFrom={dialog.cameFrom}
				online={args.online}
				onClose={closeDialog}
				onKeysArrived={() => {
					announceKeysChanged();
					argsRef.current.onKeysArrived();
				}}
				onOpenWorkspace={(workspaceId) => leaveThen(() => {
					setDialog(null);
					argsRef.current.onOpenWorkspace(workspaceId);
				})}
			/>
		);
	} else if (dialog?.kind === 'old-phrase' && args.userId) {
		element = (
			<FindOldPhrase
				t={args.t}
				userId={args.userId}
				appDeviceId={args.appDeviceId}
				online={args.online}
				workspaceNames={Object.fromEntries(args.encryptedWorkspaces.map((workspace) => [workspace.id.toLowerCase(), workspace.name]))}
				cameFrom={dialog.cameFrom ? { id: dialog.cameFrom.id.toLowerCase(), name: dialog.cameFrom.name } : null}
				onClose={closeDialog}
				onKeysArrived={() => {
					announceKeysChanged();
					argsRef.current.onKeysArrived();
				}}
				onOpenWorkspace={(workspaceId) => leaveThen(() => {
					setDialog(null);
					argsRef.current.onOpenWorkspace(workspaceId);
				})}
			/>
		);
	} else if (dialog?.kind === 'delete-locked' && args.userId) {
		element = (
			<DeleteLockedWorkspace
				t={args.t}
				userId={args.userId}
				workspaceId={dialog.workspaceId}
				name={dialog.name}
				online={args.online}
				onClose={closeDialog}
				onBeforeDelete={(workspaceId) => argsRef.current.onBeforeWorkspaceDelete(workspaceId)}
				onDeleted={(workspaceId, next) => leaveThen(() => {
					setDialog(null);
					argsRef.current.onWorkspaceDeleted(workspaceId, next);
				})}
			/>
		);
	} else if (dialog?.kind === 'answer' && args.userId) {
		element = (
			<AnswerDeviceRequest
				t={args.t}
				userId={args.userId}
				request={dialog.request}
				lock={lockSettings ?? APP_LOCK_OFF}
				onClose={closeDialog}
				onSignOutOthers={args.onSignOutOthers}
				onChangePassword={() => leaveThen(() => {
					setDialog(null);
					argsRef.current.onOpenAccount();
				})}
			/>
		);
	}
	if (element) element = <BackButtonTargetProvider value={back.targetRef}>{element}</BackButtonTargetProvider>;

	return {
		keysHere,
		/** Requests waiting for an answer from this device; empty unless it holds the keys. */
		requests: openRequests,
		refreshRequests,
		devices,
		/**
		 * The recovery phrase was changed on another device and nothing was left for this one: its
		 * workspaces still open, but it can't make new ones until the new phrase is typed here.
		 */
		recoveryOutOfDate,
		/**
		 * The server says this device was removed, but no device of the person's signed that removal,
		 * so this device kept its keys (decision 55). Shown in Preferences > Encryption and once a session.
		 */
		unsignedRemoval,
		/** This device is out of date and the encrypted workspace on screen was made since: it can't open it until the new phrase is typed. */
		outOfDateHere: recoveryOutOfDate && screenWorkspaceOpensHere === false,
		/**
		 * This device's keys are its own, made offline, and another device's came first: the names of the
		 * workspaces made under them, waiting to be sent. Null otherwise. Setting the device up carries them over.
		 */
		superseded,
		/** That, and the encrypted workspace on screen isn't one of them: the locked panel shows for it. */
		supersededHere: superseded !== null && screenWorkspaceOpensHere === false,
		/** The locked panel's first way in, and the touch that uses it. */
		fingerprint,
		unlockWithFingerprint,
		/** The encrypted workspace on screen was locked by Start over: its panel says so, whatever keys are here. */
		archivedHere,
		/** What's locked, as last heard, for Preferences > Encryption. Null when never told. */
		locked,
		answer: (request: PairingRequest) => setDialog({ kind: 'answer', request }),
		setUp: (startWith: 'device' | 'phrase', cameFrom: { id: string; name: string } | null) => setDialog({ kind: 'set-up', startWith, cameFrom }),
		findOldPhrase: (cameFrom: { id: string; name: string } | null) => setDialog({ kind: 'old-phrase', cameFrom }),
		deleteLocked: (workspaceId: string, name: string) => setDialog({ kind: 'delete-locked', workspaceId, name }),
		element,
	};
}
