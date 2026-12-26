// Preferences > Lock: the fingerprint lock (src/core/appLock.ts, server/appLockRouter.js).
//
// Switching it on makes a passkey on this device (the device asks for the fingerprint to do it).
// Anything that loosens it asks for the fingerprint again, or the password: switching it off, a
// longer "ask again", removing a device. Somebody who finds the phone unlocked can't quietly loosen
// it for later. Tightening asks for nothing. The setting holds on every device the person signs in
// on; each device without a synced passkey sets up its own with "Set up this device too".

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
	removeAppLockPasskey,
	updateAppLock,
	verifyFingerprint,
	writeCachedAppLock,
	type AppLockAfter,
	type AppLockSettings,
	type FingerprintAvailability,
} from '../../core/appLock';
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

// Shortest wait first: a choice later in this list loosens the lock.
const AFTER_ORDER: readonly AppLockAfter[] = AFTER_CHOICES.map((choice) => choice.value);

/** A change that loosens the lock, held until the fingerprint or the password says go. */
type Loosening = { kind: 'off' } | { kind: 'after'; value: AppLockAfter } | { kind: 'remove'; id: string };

function describeFailure(error: unknown, t: (key: string) => string): string {
	if (error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'AbortError')) return t('appLock.cancelled');
	if (error instanceof AppLockRequestError) {
		if (error.code === 'OFFLINE') return t('appLock.needsConnection');
		if (error.code === 'PASSWORD_WRONG') return t('appLock.passwordWrong');
		if (error.code === 'TOO_MANY_REQUESTS') return t('appLock.passwordTooMany');
		if (error.code === 'TOO_MANY_PASSKEYS') return t('appLock.tooManyDevices');
	}
	return t('appLock.changeFailed');
}

export function LockSection({ t, authUserId, connectionState }: Props): React.JSX.Element {
	const [availability, setAvailability] = React.useState<FingerprintAvailability | 'checking'>('checking');
	const [settings, setSettings] = React.useState<AppLockSettings>(() => (authUserId ? readCachedAppLock(authUserId) : APP_LOCK_OFF));
	const [busy, setBusy] = React.useState(false);
	const [message, setMessage] = React.useState<string | null>(null);
	// Waiting for the password, after the fingerprint was cancelled or this device has none.
	const [awaitingPassword, setAwaitingPassword] = React.useState<Loosening | null>(null);
	const [password, setPassword] = React.useState('');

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
			if (changedUserId === authUserId) setSettings(readCachedAppLock(authUserId));
		});
	}, [authUserId]);

	const on = settings.enabled && settings.passkeys.length > 0;
	const lastWhileOn = on && settings.passkeys.length === 1;
	const offline = connectionState === 'offline';
	const usable = availability === 'available' && Boolean(authUserId);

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

	const setUpThisDevice = async (): Promise<AppLockSettings> => {
		if (!authUserId) throw new Error('not signed in');
		// The name a password manager shows next to the passkey.
		const me = await fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' })
			.then((response) => (response.ok ? response.json() : null))
			.catch(() => null);
		const email = typeof me?.user?.email === 'string' ? me.user.email : '';
		const name = typeof me?.user?.name === 'string' && me.user.name ? me.user.name : email || t('appLock.appName');
		const made = await createFingerprintPasskey({ id: authUserId, name: email || name, displayName: name });
		return addAppLockPasskey({ ...made, label: t(DEVICE_LABEL_KEYS[guessDeviceKind(navigator.userAgent)]) });
	};

	const switchOn = () =>
		run(async () => {
			// Already has passkeys (another device, or switched off earlier): use this device's if it has
			// one; a device that doesn't is set up with "Set up this device too".
			if (settings.passkeys.length === 0) await setUpThisDevice();
			else if (!(await verifyFingerprint(settings.passkeys))) {
				setMessage(t('appLock.thisDeviceNotSetUp'));
				return;
			}
			store(await updateAppLock({ enabled: true }));
		});

	const apply = async (change: Loosening) => {
		if (change.kind === 'off') store(await updateAppLock({ enabled: false }));
		else if (change.kind === 'after') store(await updateAppLock({ after: change.value }));
		else store(await removeAppLockPasskey(change.id));
	};

	const loosen = (change: Loosening) =>
		run(async () => {
			setAwaitingPassword(null);
			setPassword('');
			if (await verifyFingerprint(settings.passkeys)) {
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
		void run(async () => {
			await checkAppLockPassword(password);
			setPassword('');
			setAwaitingPassword(null);
			await apply(change);
		});
	};

	const chooseAfter = (value: AppLockAfter) => {
		if (value === settings.after) return;
		if (AFTER_ORDER.indexOf(value) > AFTER_ORDER.indexOf(settings.after)) void loosen({ kind: 'after', value });
		else void run(async () => store(await updateAppLock({ after: value })));
	};

	// While the lock is on, removing a device is loosening it; while it's off there's nothing to loosen.
	const removeDevice = (id: string) => {
		if (on) void loosen({ kind: 'remove', id });
		else void run(async () => store(await removeAppLockPasskey(id)));
	};

	const unavailableReason =
		availability === 'insecure'
			? t('appLock.unavailableInsecure')
			: availability === 'no-authenticator'
				? t('appLock.unavailableNoReader')
				: availability === 'unsupported'
					? t('appLock.unavailableUnsupported')
					: null;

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
									{passkey.label || t('appLock.deviceOther')}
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
					<button
						type="button"
						className={styles.button}
						disabled={!usable || busy || offline}
						onClick={() => void run(async () => store(await setUpThisDevice()))}
					>
						{t('appLock.addThisDevice')}
					</button>
				</section>
			) : null}
		</div>
	);
}
