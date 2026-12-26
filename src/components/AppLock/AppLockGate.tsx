// The fingerprint lock's screen (src/core/appLock.ts has the rules and the WebAuthn calls).
//
// Rendered by App as a child of the signed-in tree, so it adds no hooks to App itself, and drawn
// into a container of its own at the end of <body>. While it shows, everything else in <body> is
// inert and hidden from screen readers: #root (the notes stay mounted underneath, so sync carries on
// and unlocking doesn't mean reconnecting everything) and the viewers and pop-ups that draw outside
// #root too. Nothing behind it can be seen, focused, selected or read.
//
// What it can draw:
//   - the lock screen, when the lock is on and the app opened, came back after longer away than
//     the setting allows, or the server says the lock is on and nobody has unlocked yet;
//   - a plain cover, the moment the page is hidden, so the phone's Recent apps picture doesn't show
//     notes (best effort: when that picture is taken is up to the phone), and for a few seconds
//     while there's no copy of the setting here and the server hasn't answered yet.
//
// Only a fingerprint or the password takes the lock screen away. An answer saying the lock is off
// applies from the next start: a stale or forged "off" must never open a lock that's showing.

import React from 'react';
import { createPortal } from 'react-dom';
import {
	AppLockRequestError,
	checkAppLockPassword,
	clearFreshSignIn,
	fetchAppLock,
	hasCachedAppLock,
	isFreshSignIn,
	onAppLockChanged,
	readCachedAppLock,
	shouldLockOnReturn,
	shouldLockOnStart,
	verifyFingerprint,
	writeCachedAppLock,
} from '../../core/appLock';
import styles from './AppLockGate.module.css';

type Props = {
	userId: string;
	t: (key: string) => string;
	/** The normal sign-out, which warns with the browser's own dialog if anything is still waiting to be sent. */
	onSignOut: () => void;
};

type Phase = 'idle' | 'checking' | 'failed';

/**
 * How long the plain cover waits for the server when there's no copy of the setting here. Not a
 * network guess: it's how long a person looks at a blank screen before deciding the app is broken,
 * and on two bars the answer can take minutes. It fails open (the notes show), but only on a device
 * that has never seen the lock on, and the answer still locks the app whenever it does arrive.
 */
const COVER_PATIENCE_MS = 8_000;

export function AppLockGate({ userId, t, onSignOut }: Props): React.JSX.Element | null {
	const [freshAtMount] = React.useState(() => isFreshSignIn());
	const [settings, setSettings] = React.useState(() => readCachedAppLock(userId));
	const [locked, setLocked] = React.useState(() => shouldLockOnStart(readCachedAppLock(userId), freshAtMount));
	// No copy here (a first visit, or cleared storage) and no password just now: covered until the
	// server says whether the lock is on, so notes never show in between.
	const [awaitingAnswer, setAwaitingAnswer] = React.useState(() => !hasCachedAppLock(userId) && !freshAtMount);
	const [covered, setCovered] = React.useState(false);
	const [phase, setPhase] = React.useState<Phase>('idle');
	const [passwordMode, setPasswordMode] = React.useState(false);
	const [password, setPassword] = React.useState('');
	const [message, setMessage] = React.useState<string | null>(null);
	const settingsRef = React.useRef(settings);
	settingsRef.current = settings;
	const hiddenAtRef = React.useRef<number | null>(null);
	// Unlocked by a fingerprint, the password, or a password sign-in, since the lock last showed.
	const unlockedRef = React.useRef(freshAtMount);
	const unlockButtonRef = React.useRef<HTMLButtonElement | null>(null);
	const hostRef = React.useRef<HTMLDivElement | null>(null);
	if (typeof document !== 'undefined' && !hostRef.current) {
		hostRef.current = document.createElement('div');
		hostRef.current.setAttribute('data-app-lock', '');
	}

	const showLock = React.useCallback(() => {
		unlockedRef.current = false;
		setLocked(true);
		setPhase('idle');
		setPasswordMode(false);
		setPassword('');
		setMessage(null);
	}, []);

	const unlocked = React.useCallback(() => {
		unlockedRef.current = true;
		setLocked(false);
		setPhase('idle');
		setPasswordMode(false);
		setPassword('');
		setMessage(null);
	}, []);

	// The password-sign-in pass is for this one mount.
	React.useEffect(() => {
		clearFreshSignIn();
	}, []);

	React.useEffect(() => {
		const host = hostRef.current;
		if (!host) return undefined;
		document.body.appendChild(host);
		return () => host.remove();
	}, []);

	// The server's answer, when it can be had: as it mounts, and again whenever the connection comes
	// back, so a device with no copy that opened offline still locks once it learns the lock is on.
	// "On" locks unless someone already unlocked; "off" only updates the copy here (see the top).
	React.useEffect(() => {
		let cancelled = false;
		const ask = () => {
			fetchAppLock()
				.then((fresh) => {
					if (cancelled) return;
					writeCachedAppLock(userId, fresh);
					// setLocked, not showLock: an answer landing while the lock screen already shows mustn't
					// wipe a password half typed into it.
					if (shouldLockOnStart(fresh, false) && !unlockedRef.current) setLocked(true);
				})
				.catch(() => {
					// Offline, or the server said no: the copy here stands.
				})
				.finally(() => {
					if (!cancelled) setAwaitingAnswer(false);
				});
		};
		ask();
		const patience = window.setTimeout(() => setAwaitingAnswer(false), COVER_PATIENCE_MS);
		window.addEventListener('online', ask);
		return () => {
			cancelled = true;
			window.clearTimeout(patience);
			window.removeEventListener('online', ask);
		};
	}, [userId]);

	React.useEffect(
		() =>
			onAppLockChanged((changedUserId) => {
				if (changedUserId === userId) setSettings(readCachedAppLock(userId));
			}),
		[userId],
	);

	React.useEffect(() => {
		const lockIsOn = () => settingsRef.current.enabled && settingsRef.current.passkeys.length > 0;
		const onHidden = () => {
			if (hiddenAtRef.current === null) hiddenAtRef.current = Date.now();
			if (lockIsOn()) setCovered(true);
		};
		const onVisibilityChange = () => {
			if (document.visibilityState === 'hidden') {
				onHidden();
				return;
			}
			if (shouldLockOnReturn(settingsRef.current, hiddenAtRef.current, Date.now())) showLock();
			hiddenAtRef.current = null;
			setCovered(false);
		};
		document.addEventListener('visibilitychange', onVisibilityChange);
		window.addEventListener('pagehide', onHidden);
		return () => {
			document.removeEventListener('visibilitychange', onVisibilityChange);
			window.removeEventListener('pagehide', onHidden);
		};
	}, [showLock]);

	const hidden = locked || covered || awaitingAnswer;

	// Everything in <body> but the lock goes inert, including anything added while it shows (a viewer
	// that opens a portal, say). Only attributes set here are put back afterwards.
	React.useEffect(() => {
		if (!hidden) return undefined;
		const host = hostRef.current;
		const before = new Map<Element, { inert: string | null; ariaHidden: string | null }>();
		const shut = (element: Element) => {
			if (element === host || before.has(element)) return;
			before.set(element, { inert: element.getAttribute('inert'), ariaHidden: element.getAttribute('aria-hidden') });
			element.setAttribute('inert', '');
			element.setAttribute('aria-hidden', 'true');
		};
		for (const element of Array.from(document.body.children)) shut(element);
		const observer = new MutationObserver((records) => {
			for (const record of records) {
				for (const node of Array.from(record.addedNodes)) {
					if (node instanceof Element && node.parentElement === document.body) shut(node);
				}
			}
		});
		observer.observe(document.body, { childList: true });
		return () => {
			observer.disconnect();
			for (const [element, was] of before) {
				if (was.inert === null) element.removeAttribute('inert');
				else element.setAttribute('inert', was.inert);
				if (was.ariaHidden === null) element.removeAttribute('aria-hidden');
				else element.setAttribute('aria-hidden', was.ariaHidden);
			}
		};
	}, [hidden]);

	// Keyboard and screen-reader users land on the way out of the lock, not somewhere behind it.
	React.useEffect(() => {
		if (locked && !passwordMode) unlockButtonRef.current?.focus();
	}, [locked, passwordMode]);

	const unlock = async () => {
		setPhase('checking');
		setMessage(null);
		if (await verifyFingerprint(settingsRef.current.passkeys)) unlocked();
		else {
			setPhase('failed');
			setMessage(t('appLock.failed'));
		}
	};

	const unlockWithPassword = async (event: React.FormEvent) => {
		event.preventDefault();
		if (!password) return;
		setMessage(null);
		setPhase('checking');
		try {
			await checkAppLockPassword(password);
			unlocked();
		} catch (error) {
			setPhase('idle');
			const code = error instanceof AppLockRequestError ? error.code : '';
			setMessage(
				code === 'PASSWORD_WRONG'
					? t('appLock.passwordWrong')
					: code === 'TOO_MANY_REQUESTS'
						? t('appLock.passwordTooMany')
						: code === 'OFFLINE'
							? t('appLock.passwordOffline')
							: t('appLock.passwordFailed'),
			);
		}
	};

	// Signing out offline can't reach the server, so the browser would keep the sign-in and the app
	// would come back unlocked next time. Only online, then.
	const signOut = async () => {
		setPhase('checking');
		setMessage(null);
		try {
			await fetchAppLock();
		} catch (error) {
			setPhase('idle');
			if (error instanceof AppLockRequestError && error.code === 'OFFLINE') {
				setMessage(t('appLock.signOutOffline'));
				return;
			}
		}
		setPhase('idle');
		onSignOut();
	};

	const host = hostRef.current;
	if (!hidden || !host) return null;

	if (!locked) {
		return createPortal(
			<div className={styles.screen} aria-hidden="true">
				<p className={styles.appName}>{t('appLock.appName')}</p>
			</div>,
			host,
		);
	}

	const checking = phase === 'checking';
	return createPortal(
		<div className={styles.screen} role="dialog" aria-modal="true" aria-labelledby="app-lock-title">
			<div className={styles.panel}>
				<p className={styles.appName}>{t('appLock.appName')}</p>
				<h1 id="app-lock-title" className={styles.title}>
					{t('appLock.lockedTitle')}
				</h1>
				{passwordMode ? (
					<form className={styles.form} onSubmit={(event) => void unlockWithPassword(event)}>
						<label className={styles.label} htmlFor="app-lock-password">
							{t('appLock.passwordLabel')}
						</label>
						{/* Not "current-password": a saved password filled in with one tap would open the lock
						    for whoever is holding the phone. */}
						<input
							id="app-lock-password"
							className={styles.input}
							type="password"
							autoComplete="new-password"
							autoFocus
							value={password}
							onChange={(event) => setPassword(event.target.value)}
							disabled={checking}
						/>
						{/* Its own line from the start, so nothing jumps when a message appears. */}
						<p className={styles.message} role="status">
							{message ?? ''}
						</p>
						<button type="submit" className={styles.primary} disabled={checking || !password}>
							{t('appLock.passwordUnlock')}
						</button>
						<button
							type="button"
							className={styles.secondary}
							onClick={() => {
								setPasswordMode(false);
								setMessage(null);
								setPhase('idle');
							}}
							disabled={checking}
						>
							{t('appLock.useFingerprint')}
						</button>
					</form>
				) : (
					<>
						<p className={styles.hint}>{t('appLock.lockedHint')}</p>
						<button ref={unlockButtonRef} type="button" className={styles.primary} onClick={() => void unlock()} disabled={checking}>
							{checking ? t('appLock.checking') : t('appLock.unlock')}
						</button>
						<p className={styles.message} role="status">
							{message ?? ''}
						</p>
						<button
							type="button"
							className={styles.secondary}
							onClick={() => {
								setPasswordMode(true);
								setMessage(null);
							}}
							disabled={checking}
						>
							{t('appLock.usePassword')}
						</button>
					</>
				)}
				<p className={styles.note}>{t('appLock.privacyNote')}</p>
			</div>
			<button type="button" className={styles.signOut} onClick={() => void signOut()} disabled={checking}>
				{t('appLock.signOut')}
			</button>
		</div>,
		host,
	);
}
