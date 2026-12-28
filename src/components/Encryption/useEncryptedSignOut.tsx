import React from 'react';
import { readCachedAppLock } from '../../core/appLock';
import { BackButtonTargetProvider, useBackButtonLayer } from '../../core/backButtonLayer';
import { toHex } from '../../core/crypto/bytes';
import { describeDevice } from '../../core/e2ee/deviceNames';
import { deviceKeyStore } from '../../core/e2ee/keyStore';
import { announceKeysChanged } from '../../core/e2ee/keysHere';
import { readCachedOwnDevices } from '../../core/e2ee/ownDevicesHere';
import { revokeOwnDevice } from '../../core/e2ee/pairingApi';
import { removeOwnDevice } from '../../core/e2ee/deviceRemoval';
import { readCachedPasskeyCopies } from '../../core/e2ee/passkeyCopiesHere';
import { findUnsentEncryptedChanges, removeEncryptedWorkspacesHere, sweepWorkspaceEntries, type LocalRoomRemover, type UnsentEncryptedChange } from '../../core/e2ee/signOutHere';
import { encryptedWorkspacesHere } from '../../core/e2ee/encryptedWorkspaceSet';
import { deviceKeyIdHere } from '../../core/e2ee/workspaceKeys';
import { ENCRYPTED_SIGN_OUT_HISTORY_KEY } from '../../core/overlayHistory';
import { onRoomOfflineEditsChanged } from '../../core/roomOfflineEditMarkers';
import { EncryptedSignOut, type SignOutWaysBack } from './EncryptedSignOut';

// A chosen sign-out on a device with encrypted workspaces (canvas board 5), kept out of App.tsx. App
// calls start() where it used to call signOut(); this decides whether there's anything to say first,
// shows the screen (in App, or inside the fingerprint lock when started from there, since the lock
// makes everything else on the page inert), takes the encrypted workspaces off the device, and then
// hands over to App's own sign-out.

type Args = {
	t: (key: string) => string;
	userId: string | null;
	deviceId: string;
	online: boolean;
	/** Whether this device holds the person's keys (useDeviceChecks.keysHere). */
	keysHere: boolean | null;
	encryptedWorkspaces: ReadonlyArray<{ id: string; name: string }>;
	rooms: LocalRoomRemover;
	/** App's sign-out. `alreadySignedOutOnServer`: removing this device on the server signed its browser out already. */
	signOut: (options: { alreadySignedOutOnServer: boolean }) => Promise<void>;
};

type Open = { fromLock: boolean; unsent: UnsentEncryptedChange[]; waysBack: SignOutWaysBack; busy: boolean };

export function useEncryptedSignOut(args: Args) {
	const [open, setOpen] = React.useState<Open | null>(null);
	const argsRef = React.useRef(args);
	argsRef.current = args;
	const ids = React.useMemo(() => args.encryptedWorkspaces.map((workspace) => workspace.id), [args.encryptedWorkspaces]);
	const idsRef = React.useRef(ids);
	idsRef.current = ids;

	const unsentNow = React.useCallback(async () => {
		const { userId, deviceId } = argsRef.current;
		if (!userId) return [];
		return findUnsentEncryptedChanges({ userId, deviceId, encryptedWorkspaceIds: idsRef.current });
	}, []);

	// The screens still showing redraw once more as their rooms go (the grid saves its layout as it
	// does), so once the sign-out has really happened, and they're gone, it all runs once more.
	const afterSignOutRef = React.useRef<string[] | null>(null);
	React.useEffect(() => {
		const ids = afterSignOutRef.current;
		if (args.userId !== null || !ids) return;
		afterSignOutRef.current = null;
		void argsRef.current.rooms.removeLocalWorkspaceData(ids).catch(() => undefined);
		try {
			sweepWorkspaceEntries(ids);
		} catch {
			// Storage blocked: nothing could have been written there either.
		}
	}, [args.userId]);

	const remove = React.useCallback(async (): Promise<boolean> => {
		const { userId, deviceId, online, rooms } = argsRef.current;
		if (!userId) return false;
		// The removal's own list is wider (the device's too), and this one is only a first guess for
		// the sweep once signed out; it's replaced by what was really removed.
		afterSignOutRef.current = [...idsRef.current, ...encryptedWorkspacesHere(userId)];
		const result = await removeEncryptedWorkspacesHere({
			store: deviceKeyStore(),
			rooms,
			userId,
			deviceId,
			encryptedWorkspaceIds: idsRef.current,
			// Signed with the keys still here (decision 55): removeEncryptedWorkspacesHere removes the
			// device on the server first and deletes the keys last.
			removeDeviceOnServer: online
				? (deviceKeyId: string) => removeOwnDevice({ store: deviceKeyStore(), userId, deviceKeyId, send: revokeOwnDevice })
				: null,
		});
		afterSignOutRef.current = [...result.removedWorkspaceIds];
		announceKeysChanged();
		return result.removedOnServer;
	}, []);

	/** Instead of App's signOut(), on a sign-out the person chose. */
	const start = React.useCallback(async (options: { fromLock: boolean }) => {
		const { userId, keysHere, encryptedWorkspaces, t } = argsRef.current;
		// What the device knows counts, not only the server's list: a workspace that's left that list
		// can still have notes, titles or unsent changes here.
		const knownHere = userId ? encryptedWorkspacesHere(userId) : [];
		if (!userId || (keysHere !== true && encryptedWorkspaces.length === 0 && knownHere.length === 0)) {
			await argsRef.current.signOut({ alreadySignedOutOnServer: false });
			return;
		}
		const [unsent, hereKey] = await Promise.all([unsentNow().catch(() => []), deviceKeyIdHere(deviceKeyStore(), userId).catch(() => null)]);
		if (unsent.length === 0 && (keysHere !== true || (encryptedWorkspaces.length === 0 && knownHere.length === 0))) {
			// Nothing to say (no keys to lose here, or keys with no workspace left, and nothing unsent):
			// just leave nothing behind. Anything unsent always gets the screen.
			const removedOnServer = await remove().catch(() => false);
			await argsRef.current.signOut({ alreadySignedOutOnServer: removedOnServer });
			return;
		}
		const copied = readCachedPasskeyCopies(userId)?.credentialIds ?? [];
		const passkeys = readCachedAppLock(userId).passkeys.filter((passkey) => copied.includes(passkey.credentialId)).map((passkey) => passkey.label || t('appLock.deviceOther'));
		const here = hereKey ? toHex(hereKey) : null;
		const devices = (readCachedOwnDevices(userId) ?? []).filter((device) => device.keyId !== here).map((device) => describeDevice(device.appDeviceId) || t('encryptionPrefs.unnamedDevice'));
		setOpen({ fromLock: options.fromLock, unsent, waysBack: { passkeys, devices }, busy: false });
	}, [remove, unsentNow]);

	// While it's open, each unsent change that goes says Sent in its place: told by the markers
	// themselves when one clears, and asked again when the connection changes. No timer.
	const isOpen = open !== null;
	React.useEffect(() => {
		if (!isOpen) return;
		let alive = true;
		const refresh = () => {
			void unsentNow().then((unsent) => {
				if (alive) setOpen((current) => (current ? { ...current, unsent } : current));
			}, () => undefined);
		};
		refresh();
		const stop = onRoomOfflineEditsChanged(refresh);
		return () => {
			alive = false;
			stop();
		};
	}, [isOpen, args.online, unsentNow]);

	const stay = React.useCallback(() => setOpen(null), []);
	const confirm = React.useCallback(async () => {
		setOpen((current) => (current ? { ...current, busy: true } : current));
		const removedOnServer = await remove().catch(() => false);
		setOpen(null);
		await argsRef.current.signOut({ alreadySignedOutOnServer: removedOnServer });
	}, [remove]);

	// The phone's Back button is Stay signed in. From the lock screen the lock owns Back.
	const back = useBackButtonLayer(ENCRYPTED_SIGN_OUT_HISTORY_KEY, isOpen && !open?.fromLock, stay);

	const screen = open ? (
		<EncryptedSignOut
			t={args.t}
			workspaces={args.encryptedWorkspaces}
			unsent={open.unsent}
			online={args.online}
			waysBack={open.waysBack}
			hideNames={open.fromLock}
			busy={open.busy}
			onStay={stay}
			onSignOut={() => void confirm()}
		/>
	) : null;

	return {
		start,
		/** Rendered by App, unless it was started from the lock. */
		element: open && !open.fromLock ? <BackButtonTargetProvider value={back.targetRef}>{screen}</BackButtonTargetProvider> : null,
		/** Rendered inside the fingerprint lock when it was started there. */
		lockElement: open?.fromLock ? screen : null,
	};
}
