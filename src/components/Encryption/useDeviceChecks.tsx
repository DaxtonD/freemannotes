import React from 'react';
import { BackButtonTargetProvider, useBackButtonLayer } from '../../core/backButtonLayer';
import { DEVICE_CHECK_HISTORY_KEY } from '../../core/overlayHistory';
import { describeDevice } from '../../core/e2ee/deviceNames';
import { announceKeysChanged, useKeysHere } from '../../core/e2ee/keysHere';
import { listOwnKeyDevices, listPairingRequests, readOwnDeviceStanding, type PairingRequest } from '../../core/e2ee/pairingApi';
import { toHex } from '../../core/crypto/bytes';
import { deviceKeyStore } from '../../core/e2ee/keyStore';
import { deviceKeyIdHere, removeEncryptionKeysHere } from '../../core/e2ee/workspaceKeys';
import { AnswerDeviceRequest } from './AnswerDeviceRequest';
import type { KeyHoldingDevice } from './EncryptedWorkspaceLocked';
import { SetUpThisDevice } from './SetUpThisDevice';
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
	/** Keys arrived on this device: rooms waiting for a key get another go. */
	onKeysArrived: () => void;
	onOpenWorkspace: (workspaceId: string) => void;
	onSignOutOthers: () => Promise<boolean>;
	/** Opens the account window (Change password lives there). */
	onOpenAccount: () => void;
};

type Dialog =
	| { kind: 'set-up'; startWith: 'device' | 'phrase'; cameFrom: { id: string; name: string } | null }
	| { kind: 'answer'; request: PairingRequest }
	| null;

export function useDeviceChecks(args: Args) {
	const keysHere = useKeysHere(args.userId);
	const [requests, setRequests] = React.useState<PairingRequest[]>([]);
	const [devices, setDevices] = React.useState<KeyHoldingDevice[] | null>(null);
	const [dialog, setDialog] = React.useState<Dialog>(null);
	const argsRef = React.useRef(args);
	argsRef.current = args;

	const canAnswer = Boolean(args.userId) && keysHere === true;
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
	// Only when the server says outright that this device was removed: a device it doesn't know yet
	// (set up offline, not sent) keeps them. Asked on start and whenever a check's nudge arrives, which
	// removing a device sends.
	React.useEffect(() => {
		const userId = args.userId;
		if (!userId || keysHere !== true || !args.online) return;
		let alive = true;
		const check = async () => {
			const keyId = await deviceKeyIdHere(deviceKeyStore(), userId).catch(() => null);
			if (!keyId || !alive) return;
			const standing = await readOwnDeviceStanding(toHex(keyId)).catch(() => 'unknown' as const);
			if (standing !== 'removed' || !alive) return;
			await removeEncryptionKeysHere(deviceKeyStore(), userId).catch((error) => console.warn('[e2ee] could not drop the keys of a removed device', error));
			announceKeysChanged();
		};
		void check();
		const onNews = () => void check();
		window.addEventListener(PAIRING_NEWS_EVENT, onNews);
		return () => {
			alive = false;
			window.removeEventListener(PAIRING_NEWS_EVENT, onNews);
		};
	}, [args.userId, args.online, keysHere]);

	// Who could send the keys, for the locked panel's line. Asked when it shows and when back online.
	const wantDevices = Boolean(args.userId) && keysHere === false && args.lockedWorkspaceOpen && args.online;
	React.useEffect(() => {
		if (!wantDevices) return;
		let alive = true;
		void listOwnKeyDevices().then(
			(rows) => { if (alive) setDevices(rows.map((row) => ({ name: describeDevice(row.appDeviceId), createdAt: row.createdAt }))); },
			() => { if (alive) setDevices(null); },
		);
		return () => { alive = false; };
	}, [wantDevices]);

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
				workspaceIds={() => argsRef.current.encryptedWorkspaces.map((workspace) => workspace.id)}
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
	} else if (dialog?.kind === 'answer' && args.userId) {
		element = (
			<AnswerDeviceRequest
				t={args.t}
				userId={args.userId}
				request={dialog.request}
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
		answer: (request: PairingRequest) => setDialog({ kind: 'answer', request }),
		setUp: (startWith: 'device' | 'phrase', cameFrom: { id: string; name: string } | null) => setDialog({ kind: 'set-up', startWith, cameFrom }),
		element,
	};
}
