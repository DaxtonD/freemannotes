// Preferences > Lock: the fingerprint lock (src/core/appLock.ts, server/appLockRouter.js).
//
// Switching it on makes a passkey on this device (the device asks for the fingerprint to do it).
// Undoing it asks for the fingerprint again, or the password: switching it off, or removing a
// passkey while it's on. Somebody who finds the phone unlocked can't quietly take the lock away
// for later. When to ask again is a preference and asks for nothing: to use a longer wait, somebody
// would need the phone again, past its own screen lock.
//
// The setting holds on every device the person signs in on, and a passkey kept by a password manager
// that syncs (Bitwarden, Google, Apple) opens all of them. Browsers won't say which device holds
// which passkey, so the "This device" box says what's known here: a passkey that has answered here
// (it's remembered), not tried yet (Try it now), or tried without luck (Set up this device, which
// refuses to make a second passkey where the device already has one). Every fingerprint that works
// here is remembered as this device's passkey.

import React from 'react';
import {
	APP_LOCK_OFF,
	AppLockRequestError,
	addAppLockPasskey,
	checkAppLockPassword,
	createFingerprintPasskey,
	fetchAppLock,
	fingerprintAvailability,
	guessDeviceKind,
	onAppLockChanged,
	readCachedAppLock,
	readThisDeviceCredentialId,
	rememberThisDevicePasskey,
	removeAppLockPasskey,
	thisDevicePasskey,
	updateAppLock,
	verifyFingerprint,
	writeCachedAppLock,
	type AppLockAfter,
	type AppLockSettings,
	type FingerprintAvailability,
} from '../../core/appLock';
import { useKeysHere } from '../../core/e2ee/keysHere';
import prefStyles from './PreferencesModal.module.css';
import styles from './LockSection.module.css';

type Props = {
	t: (key: string) => string;
	authUserId: string | null;
	connectionState: 'connected' | 'connecting' | 'offline';
};

const DEVICE_LABEL_KEYS: Record<ReturnType<typeof guessDeviceKind>, string> = {
	android: 'appLock.deviceAndroid',
	iphone: 'appLock.deviceIphone',
	ipad: 'appLock.deviceIpad',
	windows: 'appLock.deviceWindows',
	mac: 'appLock.deviceMac',
	other: 'appLock.deviceOther',
};

const AFTER_CHOICES: readonly { value: AppLockAfter; labelKey: string }[] = [
	{ value: 'open', labelKey: 'appLock.afterOpen' },
	{ value: '5m', labelKey: 'appLock.after5m' },
	{ value: '1h', labelKey: 'appLock.after1h' },
];

/** A change that undoes the lock, held until the fingerprint or the password says go. */
type Loosening = { kind: 'off' } | { kind: 'remove'; id: string; password?: string };

function describeFailure(error: unknown, t: (key: string) => string): string {
	if (error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'AbortError')) return t('appLock.cancelled');
	if (error instanceof AppLockRequestError) {
		if (error.code === 'OFFLINE') return t('appLock.needsConnection');
		if (error.code === 'PASSWORD_WRONG') return t('appLock.passwordWrong');
		if (error.code === 'TOO_MANY_REQUESTS') return t('appLock.passwordTooMany');
		if (error.code === 'TOO_MANY_PASSKEYS') return t('appLock.tooManyDevices');
		if (error.code === 'PASSWORD_NEEDED') return t('appLock.passkeyRemoveNeedsPassword');
	}
	return t('appLock.changeFailed');
}

export function LockSection({ t, authUserId, connectionState }: Props): React.JSX.Element {
	const [availability, setAvailability] = React.useState<FingerprintAvailability | 'checking'>('checking');
	const [settings, setSettings] = React.useState<AppLockSettings>(() => (authUserId ? readCachedAppLock(authUserId) : APP_LOCK_OFF));
	const [thisDeviceId, setThisDeviceId] = React.useState<string | null>(() => (authUserId ? readThisDeviceCredentialId(authUserId) : null));
	// Try it now (or switching on) didn't find a passkey here: offer to set one up.
	const [missing, setMissing] = React.useState(false);
	const [busy, setBusy] = React.useState(false);
	const [message, setMessage] = React.useState<string | null>(null);
	// Whether this device opens encrypted workspaces: then switching on also says the fingerprint opens
	// them (canvas board 9), since its copy of the keys is made at the next unlock here.
	const keysHere = useKeysHere(authUserId);
	const sayEncryptedToo = () => {
		if (keysHere === true) setMessage(t('appLock.encryptedToo'));
	};
	// Waiting for the password, after the fingerprint was cancelled or this device has none.
	const [awaitingPassword, setAwaitingPassword] = React.useState<Loosening | null>(null);
	const [password, setPassword] = React.useState('');
	// The passkey waiting for the password because it also opens the encrypted workspaces (decision
	// 55): the server won't remove it on the fingerprint alone, so its keys copy can't be stripped
	// by whoever happens to hold a signed-in phone.
	const [keysPasswordFor, setKeysPasswordFor] = React.useState<string | null>(null);

	React.useEffect(() => {
		let cancelled = false;
		void fingerprintAvailability().then((result) => {
			if (!cancelled) setAvailability(result);
		});
		return () => {
			cancelled = true;
		};
	}, []);

	React.useEffect(() => {
		if (!authUserId) return undefined;
		fetchAppLock()
			.then((fresh) => writeCachedAppLock(authUserId, fresh))
			.catch(() => {
				// Offline: the cached setting is shown, and changing it says it needs a connection.
			});
		return onAppLockChanged((changedUserId) => {
			if (changedUserId !== authUserId) return;
			setSettings(readCachedAppLock(authUserId));
			setThisDeviceId(readThisDeviceCredentialId(authUserId));
		});
	}, [authUserId]);

	const on = settings.enabled && settings.passkeys.length > 0;
	const lastWhileOn = on && settings.passkeys.length === 1;
	const offline = connectionState === 'offline';
	const usable = availability === 'available' && Boolean(authUserId);
	const known = thisDevicePasskey(settings, thisDeviceId);

	const store = (next: AppLockSettings) => {
		if (authUserId) writeCachedAppLock(authUserId, next);
		setSettings(next);
	};

	const run = async (work: () => Promise<void>) => {
		setBusy(true);
		setMessage(null);
		try {
			await work();
		} catch (error) {
			setMessage(describeFailure(error, t));
		} finally {
			setBusy(false);
		}
	};

	/** The fingerprint against this person's passkeys; one that works becomes this device's. */
	const fingerprintWorks = async (): Promise<boolean> => {
		const credentialId = await verifyFingerprint(settings.passkeys);
		if (credentialId && authUserId) rememberThisDevicePasskey(authUserId, credentialId);
		if (credentialId) setMissing(false);
		return credentialId !== null;
	};

	const setUpThisDevice = async (): Promise<AppLockSettings> => {
		if (!authUserId) throw new Error('not signed in');
		// The name a password manager shows next to the passkey.
		const me = await fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' })
			.then((response) => (response.ok ? response.json() : null))
			.catch(() => null);
		const email = typeof me?.user?.email === 'string' ? me.user.email : '';
		const name = typeof me?.user?.name === 'string' && me.user.name ? me.user.name : email || t('appLock.appName');
		const made = await createFingerprintPasskey({ id: authUserId, name: email || name, displayName: name }, settings.passkeys);
		const next = await addAppLockPasskey({ ...made, label: t(DEVICE_LABEL_KEYS[guessDeviceKind(navigator.userAgent)]) });
		rememberThisDevicePasskey(authUserId, made.credentialId);
		return next;
	};

	const switchOn = () =>
		run(async () => {
			// Already has passkeys (another device, or switched off earlier): this device's own, or one
			// synced to it. If neither answers, the "This device" box offers to set one up.
			if (settings.passkeys.length === 0) await setUpThisDevice();
			else if (!(await fingerprintWorks())) {
				setMissing(true);
				return;
			}
			store(await updateAppLock({ enabled: true }));
			sayEncryptedToo();
		});

	const tryItNow = () =>
		run(async () => {
			if (!(await fingerprintWorks())) setMissing(true);
		});

	// From the box after Try it now (or switching on) found nothing. While the lock is off, the person
	// got here by switching it on, so it goes on once the passkey is made.
	const setUpFromBox = () =>
		run(async () => {
			try {
				store(await setUpThisDevice());
			} catch (error) {
				// The device already holds one of these passkeys (told so by excludeCredentials): the
				// earlier try was a cancel, not a missing passkey.
				if (error instanceof DOMException && error.name === 'InvalidStateError') {
					setMissing(false);
					setMessage(t('appLock.alreadyHasPasskey'));
					return;
				}
				throw error;
			}
			setMissing(false);
			if (!on) {
				store(await updateAppLock({ enabled: true }));
				sayEncryptedToo();
			}
		});

	/** Remove a passkey; one holding a copy of the encryption keys asks for the password instead. */
	const removePasskeyOrAsk = async (id: string, typedPassword?: string) => {
		try {
			store(await removeAppLockPasskey(id, typedPassword));
			setKeysPasswordFor(null);
		} catch (error) {
			if (error instanceof AppLockRequestError && error.code === 'PASSWORD_NEEDED') {
				setPassword('');
				setKeysPasswordFor(id);
				return;
			}
			throw error;
		}
	};

	const apply = async (change: Loosening) => {
		if (change.kind === 'off') {
			store(await updateAppLock({ enabled: false }));
			// Nothing left to set up for: the box goes with the lock.
			setMissing(false);
		} else await removePasskeyOrAsk(change.id, change.password);
	};

	const loosen = (change: Loosening) =>
		run(async () => {
			setAwaitingPassword(null);
			setPassword('');
			if (await fingerprintWorks()) {
				await apply(change);
				return;
			}
			// No fingerprint (cancelled, or none on this device): the password does too.
			setAwaitingPassword(change);
		});

	const loosenWithPassword = (event: React.FormEvent) => {
		event.preventDefault();
		const change = awaitingPassword;
		if (!change) return;
		const typed = password;
		void run(async () => {
			await checkAppLockPassword(typed);
			setPassword('');
			setAwaitingPassword(null);
			// Already typed: a passkey that also opens the encrypted workspaces needs nothing more.
			await apply(change.kind === 'remove' ? { ...change, password: typed } : change);
		});
	};

	const removeWithKeysPassword = (event: React.FormEvent) => {
		event.preventDefault();
		const id = keysPasswordFor;
		if (!id) return;
		const typed = password;
		void run(async () => {
			await removePasskeyOrAsk(id, typed);
			setPassword('');
		});
	};

	const chooseAfter = (value: AppLockAfter) => {
		if (value === settings.after) return;
		void run(async () => store(await updateAppLock({ after: value })));
	};

	// While the lock is on, removing a passkey is undoing it; while it's off there's nothing to undo.
	const removeDevice = (id: string) => {
		if (on) void loosen({ kind: 'remove', id });
		else void run(async () => removePasskeyOrAsk(id));
	};

	const unavailableReason =
		availability === 'insecure'
			? t('appLock.unavailableInsecure')
			: availability === 'no-authenticator'
				? t('appLock.unavailableNoReader')
				: availability === 'unsupported'
					? t('appLock.unavailableUnsupported')
					: null;

	const deviceName = (label: string) => label || t('appLock.deviceOther');

	// What the box says about this device, and its one button. The button keeps its place in every
	// state: only its words change, and only because of something just tapped.
	const box = (() => {
		const noReader = availability !== 'checking' && !usable;
		if (noReader) return { tone: 'info', text: t('appLock.thisDeviceNoReader'), button: t('appLock.tryItNow'), action: null };
		if (known) {
			return {
				tone: 'info',
				text: t('appLock.thisDeviceKnown').replace('{device}', deviceName(known.label)),
				button: t('appLock.thisDeviceIsSetUp'),
				action: null,
			};
		}
		if (missing) {
			return {
				tone: 'warn',
				text: on ? t('appLock.thisDeviceMissing') : t('appLock.thisDeviceMissingOff'),
				button: t('appLock.setUpThisDevice'),
				// Making a passkey has to tell the server about it.
				action: offline ? null : setUpFromBox,
			};
		}
		return { tone: 'info', text: t('appLock.thisDeviceUnknown'), button: t('appLock.tryItNow'), action: usable ? tryItNow : null };
	})();

	return (
		<div className={styles.section}>
			<label className={`${prefStyles.toggleRow}${!usable || offline || busy ? ` ${prefStyles.toggleRowDisabled}` : ''}`}>
				<span className={prefStyles.toggleLabel}>
					<span className={prefStyles.toggleTitle}>{t('appLock.switchLabel')}</span>
					<span className={prefStyles.toggleDescription}>{t('appLock.explain')}</span>
				</span>
				<input
					type="checkbox"
					className={prefStyles.toggleCheckbox}
					checked={on}
					disabled={!usable || offline || busy}
					onChange={() => void (on ? loosen({ kind: 'off' }) : switchOn())}
				/>
			</label>

			{on || missing ? (
				<div className={`${styles.thisDevice}${box.tone === 'warn' ? ` ${styles.thisDeviceWarn}` : ''}`}>
					<span className={styles.thisDeviceTitle}>{t('appLock.thisDeviceTitle')}</span>
					{/* Three lines reserved, so the box is the same height whatever it says. */}
					<p className={styles.thisDeviceText}>{box.text}</p>
					<button type="button" className={styles.thisDeviceButton} disabled={!box.action || busy} onClick={() => box.action?.()}>
						{box.button}
					</button>
				</div>
			) : null}

			{/* Reserved lines: a reason or a message appearing never moves what's below. */}
			<p className={styles.status} role="status">
				{unavailableReason ?? (offline ? t('appLock.needsConnection') : message ?? '')}
			</p>

			{awaitingPassword ? (
				<form className={styles.passwordForm} onSubmit={loosenWithPassword}>
					<label htmlFor="lock-confirm-password" className={styles.passwordLabel}>
						{awaitingPassword.kind === 'off' ? t('appLock.offPasswordLabel') : t('appLock.confirmPasswordLabel')}
					</label>
					{/* Not "current-password": a saved password filled in with one tap would be no check at all
					    for whoever is holding the phone. */}
					<input
						id="lock-confirm-password"
						type="password"
						autoComplete="new-password"
						autoFocus
						className={styles.passwordInput}
						value={password}
						onChange={(event) => setPassword(event.target.value)}
						disabled={busy}
					/>
					<div className={styles.row}>
						<button type="submit" className={styles.button} disabled={busy || !password}>
							{awaitingPassword.kind === 'off' ? t('appLock.switchOff') : t('appLock.confirm')}
						</button>
						<button
							type="button"
							className={styles.button}
							onClick={() => {
								setAwaitingPassword(null);
								setPassword('');
							}}
							disabled={busy}
						>
							{t('common.cancel')}
						</button>
					</div>
				</form>
			) : keysPasswordFor ? (
				<form className={styles.passwordForm} onSubmit={removeWithKeysPassword}>
					<label htmlFor="lock-keys-password" className={styles.passwordLabel}>
						{t('appLock.passkeyRemoveNeedsPassword')}
					</label>
					{/* new-password for the same reason as above: one tap must not be the whole check. */}
					<input
						id="lock-keys-password"
						type="password"
						autoComplete="new-password"
						autoFocus
						className={styles.passwordInput}
						value={password}
						onChange={(event) => setPassword(event.target.value)}
						disabled={busy}
					/>
					<div className={styles.row}>
						<button type="submit" className={styles.button} disabled={busy || !password}>
							{t('appLock.confirm')}
						</button>
						<button
							type="button"
							className={styles.button}
							onClick={() => {
								setKeysPasswordFor(null);
								setPassword('');
							}}
							disabled={busy}
						>
							{t('common.cancel')}
						</button>
					</div>
				</form>
			) : null}

			<fieldset className={styles.choices} disabled={!on || busy || offline}>
				<legend className={styles.legend}>{t('appLock.askAgain')}</legend>
				{AFTER_CHOICES.map((choice) => (
					<label key={choice.value} className={styles.choice}>
						<input
							type="radio"
							name="app-lock-after"
							checked={settings.after === choice.value}
							onChange={() => chooseAfter(choice.value)}
						/>
						{t(choice.labelKey)}
					</label>
				))}
			</fieldset>
			<p className={styles.note}>{t('appLock.everyDevice')}</p>

			{settings.passkeys.length > 0 ? (
				<section className={styles.devices}>
					<h3 className={styles.devicesTitle}>{t('appLock.devicesTitle')}</h3>
					<ul className={styles.deviceList}>
						{settings.passkeys.map((passkey) => (
							<li key={passkey.id} className={styles.device}>
								<span className={styles.deviceName}>
									<span>
										{t('appLock.madeOn').replace('{device}', deviceName(passkey.label))}
										{known?.id === passkey.id ? <span className={styles.thisDeviceTag}>{t('appLock.thisDeviceTag')}</span> : null}
									</span>
									<span className={styles.deviceDate}>
										{passkey.createdAt ? t('appLock.addedOn').replace('{date}', new Date(passkey.createdAt).toLocaleDateString()) : ''}
									</span>
								</span>
								{/* The last one goes only once the lock is off, which asks for the fingerprint or
								    password: otherwise removing it would switch the lock off with no check. */}
								<button
									type="button"
									className={styles.button}
									disabled={busy || offline || lastWhileOn}
									onClick={() => removeDevice(passkey.id)}
								>
									{t('appLock.remove')}
								</button>
							</li>
						))}
					</ul>
					{lastWhileOn ? <p className={styles.note}>{t('appLock.removeLastHint')}</p> : null}
					<p className={styles.note}>{t('appLock.passkeysNote')}</p>
				</section>
			) : null}
		</div>
	);
}
