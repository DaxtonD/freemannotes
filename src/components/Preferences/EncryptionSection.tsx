import React from 'react';
import { onAppLockChanged, readCachedAppLock, type AppLockPasskey } from '../../core/appLock';
import { BackButtonTargetProvider, useBackButtonLayer } from '../../core/backButtonLayer';
import { toHex } from '../../core/crypto/bytes';
import { describeDevice } from '../../core/e2ee/deviceNames';
import { deviceKeyStore } from '../../core/e2ee/keyStore';
import { forgetCachedOwnDevices, readCachedOwnDevices, writeCachedOwnDevices } from '../../core/e2ee/ownDevicesHere';
import { listOwnKeyDevices, revokeOwnDevice, type OwnKeyDevice } from '../../core/e2ee/pairingApi';
import { NoKeysHereError, removeOwnDevice } from '../../core/e2ee/deviceRemoval';
import { onPasskeyCopiesChanged, readCachedPasskeyCopies, refreshPasskeyCopies, type KnownPasskeyCopies } from '../../core/e2ee/passkeyCopiesHere';
import { deviceKeyIdHere } from '../../core/e2ee/workspaceKeys';
import { NEW_RECOVERY_PHRASE_HISTORY_KEY, START_OVER_HISTORY_KEY } from '../../core/overlayHistory';
import { onLockedWorkspacesChanged, readLockedWorkspaces, refreshLockedWorkspaces, type KnownLocked } from '../../core/e2ee/lockedWorkspacesHere';
import { NewRecoveryPhraseSteps } from '../Encryption/NewRecoveryPhraseSteps';
import { StartOverSteps } from '../Encryption/StartOverSteps';
import { listNames } from '../Encryption/deviceCheckShared';
import { TurnOnNotifications } from '../Encryption/TurnOnNotifications';
import styles from './EncryptionSection.module.css';

// Preferences > Encryption (canvas board 7, decided 2026-12-27), three parts:
//   - Your devices: the ones that can open your encrypted workspaces, and removing one (decisions 49
//     and 49a). Removing stops it being sent keys and signs it out of Freeman. What it already opened
//     stays on it, and the words say so: taking a key back is what rotation is for (phase 8).
//   - Your fingerprint: which of the lock's passkeys also open them (a sealed copy of the keys, made
//     after an unlock with it on a device that has them; e2ee/passkeyCopy.ts), and which can't.
//   - Recovery phrase: making a new one (NewRecoveryPhraseSteps), which takes over the section.
//   - After those, when they apply: the workspaces Start over locked, with "I found my old phrase";
//     and Start over itself (StartOverSteps, plan decision 63) on a device holding none of the keys.
//
// Everything is drawn from what was last known (the device list, the lock's passkeys and the copies
// are all kept on this device), so it shows offline and nothing jumps down when the server answers.
// Remove and Make a new recovery phrase stay in place offline, greyed, with a line saying why.

type Props = {
	t: (key: string) => string;
	authUserId: string | null;
	connectionState: 'connected' | 'connecting' | 'offline';
	/** The person's encrypted workspaces, from the workspace list: a new phrase must cover every one. */
	encryptedWorkspaceIds?: readonly string[];
	/** This device missed a new phrase made elsewhere (canvas board 9): the section offers to type it instead. */
	recoveryOutOfDate?: boolean;
	/** Opens the phrase entry (the same as setting up a device), over Preferences. */
	onTypeNewPhrase?: () => void;
	/** The server says this device was removed, but no device of the person's signed it (decision 55). */
	unsignedRemoval?: boolean;
	/**
	 * This device's keys are its own, made offline, and another device's came first: the names of the
	 * workspaces made under them (useDeviceChecks). The section says so first and offers the set-up,
	 * and treats this device as holding none of the person's keys.
	 */
	superseded?: readonly string[] | null;
	/** Opens setting up this device, from another device or with the phrase, over Preferences. */
	onSetUp?: (startWith: 'device' | 'phrase') => void;
	/** The encrypted workspaces' names by lower-case id, for the ones Start over locked. */
	encryptedWorkspaceNames?: Readonly<Record<string, string>>;
	/** Opens "I found my old phrase", over Preferences. */
	onFindOldPhrase?: () => void;
};

/** Whether a lock passkey also opens the encrypted workspaces. */
export type PasskeyKeysStatus = 'opens' | 'freeman-only' | 'not-yet' | 'unknown';

export function passkeyKeysStatus(passkey: Pick<AppLockPasskey, 'credentialId' | 'prfEnabled'>, copies: KnownPasskeyCopies | null): PasskeyKeysStatus {
	// A copy is the proof, whatever the passkey said when it was made (some report PRF late).
	if (copies?.credentialIds.includes(passkey.credentialId)) return 'opens';
	if (!passkey.prfEnabled) return 'freeman-only';
	return copies ? 'not-yet' : 'unknown';
}

function fill(text: string, values: Record<string, string>): string {
	return Object.entries(values).reduce((out, [key, value]) => out.split(`{${key}}`).join(value), text);
}

export function EncryptionSection({ t, authUserId, connectionState, encryptedWorkspaceIds, recoveryOutOfDate, onTypeNewPhrase, unsignedRemoval, superseded, onSetUp, encryptedWorkspaceNames, onFindOldPhrase }: Props): React.JSX.Element {
	const online = connectionState !== 'offline';
	const [devices, setDevices] = React.useState<OwnKeyDevice[] | null>(() => (authUserId ? readCachedOwnDevices(authUserId) : null));
	const [devicesState, setDevicesState] = React.useState<'loading' | 'ready' | 'failed'>('loading');
	// This device's key id; undefined until looked up (a moment, in IndexedDB).
	const [here, setHere] = React.useState<string | null | undefined>(undefined);
	const [lock, setLock] = React.useState(() => readCachedAppLock(authUserId || ''));
	const [copies, setCopies] = React.useState(() => (authUserId ? readCachedPasskeyCopies(authUserId) : null));
	const [removing, setRemoving] = React.useState<string | null>(null);
	const [note, setNote] = React.useState<{ kind: 'done' | 'failed'; text: string } | null>(null);
	const [makingPhrase, setMakingPhrase] = React.useState(false);
	const [startingOver, setStartingOver] = React.useState(false);
	const [locked, setLocked] = React.useState<KnownLocked | null>(() => (authUserId ? readLockedWorkspaces(authUserId) : null));
	const workspaceIdsRef = React.useRef<readonly string[]>([]);
	workspaceIdsRef.current = encryptedWorkspaceIds ?? [];

	React.useEffect(() => {
		if (!authUserId) return;
		setLock(readCachedAppLock(authUserId));
		setCopies(readCachedPasskeyCopies(authUserId));
		setLocked(readLockedWorkspaces(authUserId));
		const stopLock = onAppLockChanged((userId) => {
			if (userId === authUserId) setLock(readCachedAppLock(authUserId));
		});
		const stopCopies = onPasskeyCopiesChanged((userId) => {
			if (userId === authUserId) setCopies(readCachedPasskeyCopies(authUserId));
		});
		const stopLocked = onLockedWorkspacesChanged((userId) => {
			if (userId === authUserId) setLocked(readLockedWorkspaces(authUserId));
		});
		return () => {
			stopLock();
			stopCopies();
			stopLocked();
		};
	}, [authUserId]);

	const load = React.useCallback(async () => {
		if (!authUserId) return;
		const hereBytes = await deviceKeyIdHere(deviceKeyStore(), authUserId).catch(() => null);
		setHere(hereBytes ? toHex(hereBytes) : null);
		if (!online) return;
		setDevicesState('loading');
		try {
			const listed = await listOwnKeyDevices();
			setDevices(listed);
			setDevicesState('ready');
			if (listed.length > 0) writeCachedOwnDevices(authUserId, listed);
			else forgetCachedOwnDevices(authUserId);
		} catch {
			setDevicesState('failed');
		}
		// Lands in the cache, and so in `copies`, through its event.
		void refreshPasskeyCopies(authUserId).catch(() => undefined);
		// The same for what Start over locked, and so `locked`.
		void refreshLockedWorkspaces(authUserId).catch(() => undefined);
	}, [authUserId, online]);

	React.useEffect(() => { void load(); }, [load]);

	// The phone's Back button walks back through a new phrase's screens instead of leaving Preferences.
	const closePhrase = React.useCallback(() => setMakingPhrase(false), []);
	const phraseBack = useBackButtonLayer(NEW_RECOVERY_PHRASE_HISTORY_KEY, makingPhrase, closePhrase);
	const closeStartOver = React.useCallback(() => setStartingOver(false), []);
	const startOverBack = useBackButtonLayer(START_OVER_HISTORY_KEY, startingOver, closeStartOver);

	const nameOf = (device: OwnKeyDevice) => describeDevice(device.appDeviceId) || t('encryptionPrefs.unnamedDevice');
	const remove = async (device: OwnKeyDevice) => {
		const name = nameOf(device);
		if (!window.confirm(fill(t('encryptionPrefs.removeConfirm'), { device: name }))) return;
		setRemoving(device.keyId);
		setNote(null);
		try {
			// Signed with this device's keys (decision 55); the server refuses an unsigned removal.
			await removeOwnDevice({ store: deviceKeyStore(), userId: authUserId as string, deviceKeyId: device.keyId, send: revokeOwnDevice });
			setNote({ kind: 'done', text: fill(t('encryptionPrefs.removed'), { device: name }) });
			await load();
		} catch (error) {
			setNote({ kind: 'failed', text: t(error instanceof NoKeysHereError ? 'encryptionPrefs.removeNeedsKeysHere' : 'encryptionPrefs.removeFailed') });
		} finally {
			setRemoving(null);
		}
	};

	if (!authUserId || here === undefined) {
		return (
			<div className={styles.section}>
				<p className={styles.text}>{t('common.loading')}</p>
			</div>
		);
	}

	// Keys of this device's own that lost aren't the person's: removing a device or making a new phrase
	// would be signed with the wrong identity, and the server would refuse it.
	const holdsKeysHere = here !== null && !superseded;
	const others = (devices ?? []).filter((device) => device.keyId !== here);

	if (makingPhrase) {
		return (
			<div className={styles.section}>
				<BackButtonTargetProvider value={phraseBack.targetRef}>
					<NewRecoveryPhraseSteps
						t={t}
						userId={authUserId}
						online={online}
						lock={lock}
						otherDevices={devices ? others.map((device) => describeDevice(device.appDeviceId) || '') : null}
						workspaceIds={() => workspaceIdsRef.current}
						onClose={(changed) => {
							setMakingPhrase(false);
							if (changed) void load();
						}}
					/>
				</BackButtonTargetProvider>
			</div>
		);
	}

	if (startingOver) {
		return (
			<div className={styles.section}>
				<BackButtonTargetProvider value={startOverBack.targetRef}>
					<StartOverSteps
						t={t}
						userId={authUserId}
						online={online}
						onClose={(changed) => {
							setStartingOver(false);
							if (changed) void load();
						}}
					/>
				</BackButtonTargetProvider>
			</div>
		);
	}

	let deviceList: React.ReactNode;
	if (devices && devices.length > 0) {
		deviceList = (
			<ul className={styles.list}>
				{devices.map((device) => {
					const isHere = device.keyId === here;
					return (
						<li key={device.keyId} className={styles.row}>
							<div className={styles.rowText}>
								<span className={styles.name}>{nameOf(device)}</span>
								<span className={styles.meta}>
									{device.createdAt ? fill(t('encryptionPrefs.setUpOn'), { date: new Date(device.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) }) : ''}
									{isHere ? ` · ${t('encryptionPrefs.thisDevice')}` : ''}
								</span>
							</div>
							{/* Only a device holding the keys can sign a removal (decision 55); elsewhere the line under the list says so. */}
							{isHere || !holdsKeysHere ? null : (
								<button type="button" className={styles.removeButton} onClick={() => void remove(device)} disabled={removing !== null || !online}>
									{removing === device.keyId ? t('common.loading') : t('encryptionPrefs.remove')}
								</button>
							)}
						</li>
					);
				})}
			</ul>
		);
	} else if (!online) {
		deviceList = <p className={styles.text}>{t('encryptionPrefs.needsConnection')}</p>;
	} else if (devicesState === 'failed') {
		deviceList = (
			<p className={styles.text}>
				{t('encryptionPrefs.loadFailed')}{' '}
				<button type="button" className={styles.linkButton} onClick={() => void load()}>{t('app.tryAgain')}</button>
			</p>
		);
	} else if (devicesState === 'loading') {
		deviceList = <p className={styles.text}>{t('common.loading')}</p>;
	} else {
		deviceList = <p className={styles.text}>{t('encryptionPrefs.none')}</p>;
	}

	// Missed a new phrase made elsewhere: making yet another is refused until this device has the current one.
	const stale = Boolean(recoveryOutOfDate && holdsKeysHere && onTypeNewPhrase);

	// Anyone with keys anywhere: this device, another of theirs, or a server that counts a phrase.
	const hasKeys = holdsKeysHere || (devices?.length ?? 0) > 0 || typeof copies?.generation === 'number';

	// What Start over locked (plan decision 63). With encryption set up afresh since, the old phrase
	// moves them into keys this device must hold, so a device without them is set up first.
	const lockedIds = Object.keys(locked?.workspaces ?? {}).sort((a, b) => (encryptedWorkspaceNames?.[a] || '').localeCompare(encryptedWorkspaceNames?.[b] || ''));
	const lockedNeedsSetUp = Boolean(locked?.currentIdentity) && !holdsKeysHere;
	// Start over, for someone with no way in left: offered only on a device that holds none of their
	// keys, and only when there are keys of theirs on the server to start over from.
	const showStartOver = !holdsKeysHere && (hasKeys || locked?.currentIdentity === true);

	return (
		<div className={styles.section}>
			{/* Until notifications are on here (plan decision 65). On "this device holds keys", which is
			    known before this draws, not on the device list, which arrives later and would move it. */}
			{holdsKeysHere ? <TurnOnNotifications t={t} place="prefs" /> : null}
			{unsignedRemoval ? <p className={styles.error} role="alert">{t('encryptionPrefs.unsignedRemoval')}</p> : null}
			{superseded ? (
				<section className={styles.group}>
					<p className={styles.text}>
						{superseded.length === 0
							? t('encryptionPrefs.supersededNone')
							: fill(t(superseded.length > 1 ? 'encryptionPrefs.supersededMany' : 'encryptionPrefs.superseded'), {
								names: listNames(superseded.map((name) => name || t('workspace.unnamed'))),
							})}
					</p>
					{onSetUp ? (
						<>
							<button type="button" className={styles.actionButton} onClick={() => onSetUp('device')} disabled={!online}>
								{t('deviceCheck.fromDevice')}
							</button>
							<button type="button" className={styles.actionButton} onClick={() => onSetUp('phrase')} disabled={!online}>
								{t('deviceCheck.usePhrase')}
							</button>
							{/* Kept in place, so the buttons don't move when the connection comes and goes. */}
							<p className={styles.statusLine} role="status">{online ? '' : t('deviceCheck.needsConnection')}</p>
						</>
					) : null}
				</section>
			) : null}
			<section className={styles.group}>
				<h3 className={styles.groupTitle}>{t('encryptionPrefs.devicesTitle')}</h3>
				<p className={styles.text}>{t('encryptionPrefs.intro')}</p>
				{deviceList}
				{devices && devices.length > 0 && !holdsKeysHere ? <p className={styles.text}>{t('encryptionPrefs.notHere')}</p> : null}
				{others.length > 0 && !holdsKeysHere ? <p className={styles.note}>{t('encryptionPrefs.removeNeedsKeysHere')}</p> : null}
				{devices && devices.length > 1 && !online ? <p className={styles.note}>{t('encryptionPrefs.removeNeedsConnection')}</p> : null}
				{/* After the list, so the answer appearing moves nothing above it. */}
				{note ? <p className={note.kind === 'failed' ? styles.error : styles.text} role={note.kind === 'failed' ? 'alert' : 'status'}>{note.text}</p> : null}
				<p className={styles.note}>{t('encryptionPrefs.removeLimits')}</p>
			</section>

			{hasKeys ? (
				<section className={styles.group}>
					<h3 className={styles.groupTitle}>{t('encryptionPrefs.fingerprintTitle')}</h3>
					{lock.passkeys.length === 0 ? (
						<p className={styles.text}>{t('encryptionPrefs.noPasskeys')}</p>
					) : (
						<>
							<p className={styles.text}>{t('encryptionPrefs.fingerprintIntro')}</p>
							<ul className={styles.list}>
								{lock.passkeys.map((passkey) => {
									const status = passkeyKeysStatus(passkey, copies);
									const meta = status === 'opens'
										? t('encryptionPrefs.passkeyOpensMeta')
										: status === 'freeman-only'
											? t('encryptionPrefs.passkeyFreemanOnlyMeta')
											: status === 'not-yet'
												? t(holdsKeysHere ? 'encryptionPrefs.passkeyNotYetMeta' : 'encryptionPrefs.passkeyNotYetMetaElsewhere')
												: t('encryptionPrefs.passkeyUnknownMeta');
									return (
										<li key={passkey.id} className={styles.row}>
											<div className={styles.rowText}>
												<span className={styles.name}>{fill(t('encryptionPrefs.passkeyMadeOn'), { device: passkey.label || t('appLock.deviceOther') })}</span>
												<span className={styles.meta}>{meta}</span>
											</div>
											{status === 'opens' ? (
												<span className={styles.tagYes}>{t('encryptionPrefs.passkeyOpens')}</span>
											) : status === 'freeman-only' ? (
												<span className={styles.tagNo}>{t('encryptionPrefs.passkeyFreemanOnly')}</span>
											) : status === 'not-yet' ? (
												<span className={styles.tagNo}>{t('encryptionPrefs.passkeyNotYet')}</span>
											) : null}
										</li>
									);
								})}
							</ul>
						</>
					)}
					<p className={styles.note}>{t('encryptionPrefs.passkeysNote')}</p>
				</section>
			) : null}

			{hasKeys ? (
				<section className={styles.group}>
					<h3 className={styles.groupTitle}>{t('encryptionPrefs.phraseTitle')}</h3>
					{stale ? (
						<>
							<p className={styles.text}>{t('encryptionPrefs.phraseOutOfDate')}</p>
							<p className={styles.text}>{t('encryptionPrefs.phraseOutOfDateWhat')}</p>
							<button type="button" className={styles.actionButton} onClick={onTypeNewPhrase} disabled={!online}>
								{t('encryptionPrefs.phraseTypeNew')}
							</button>
						</>
					) : (
						<>
							<p className={styles.text}>{t('encryptionPrefs.phraseAbout')}</p>
							<p className={styles.text}>{t('encryptionPrefs.phraseWhen')}</p>
							<button
								type="button"
								className={styles.actionButton}
								onClick={() => setMakingPhrase(true)}
								disabled={!online || !holdsKeysHere}
							>
								{t('encryptionPrefs.phraseButton')}
							</button>
						</>
					)}
					{/* Kept in place, so the button doesn't move when the connection comes and goes. */}
					<p className={styles.statusLine} role="status">
						{!holdsKeysHere ? t('encryptionPrefs.phraseNotHere') : !online ? t('encryptionPrefs.phraseNeedsConnection') : ''}
					</p>
				</section>
			) : null}

			{/* The last two can arrive after the rest is drawn (the server's answer), so they come last: nothing above them moves. */}
			{lockedIds.length > 0 ? (
				<section className={styles.group}>
					<h3 className={styles.groupTitle}>{t('startOver.lockedTitle')}</h3>
					<p className={styles.text}>{t('startOver.lockedIntro')}</p>
					<ul className={styles.list}>
						{lockedIds.map((id) => (
							<li key={id} className={styles.row}>
								<div className={styles.rowText}>
									<span className={styles.name}>{encryptedWorkspaceNames?.[id] || t('workspace.unnamed')}</span>
									<span className={styles.meta}>{fill(t('startOver.lockedOn'), { date: dateOf(locked?.workspaces[id]?.archivedAt) })}</span>
								</div>
							</li>
						))}
					</ul>
					{onFindOldPhrase ? (
						<button type="button" className={styles.actionButton} onClick={onFindOldPhrase} disabled={!online || lockedNeedsSetUp}>
							{t('oldPhrase.foundButton')}
						</button>
					) : null}
					<p className={styles.statusLine} role="status">
						{!online ? t('deviceCheck.phraseNeedsConnection') : lockedNeedsSetUp ? t('startOver.lockedSetUpFirst') : ''}
					</p>
				</section>
			) : null}

			{showStartOver ? (
				<section className={styles.group}>
					<h3 className={styles.groupTitle}>{t('startOver.groupTitle')}</h3>
					<p className={styles.text}>{t('startOver.groupBody')}</p>
					<p className={styles.note}>{t('startOver.groupBreach')}</p>
					<button type="button" className={styles.actionButton} onClick={() => setStartingOver(true)} disabled={!online}>
						{t('startOver.open')}
					</button>
					<p className={styles.statusLine} role="status">{online ? '' : t('startOver.needsConnection')}</p>
				</section>
			) : null}
		</div>
	);
}

function dateOf(iso: string | undefined): string {
	const date = new Date(iso || '');
	return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}
