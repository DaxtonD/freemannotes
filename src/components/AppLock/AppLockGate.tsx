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
//     the setting allows, or the server says the lock is on and nobody has unlocked yet. On a device
//     that has unlocked with the fingerprint before, it asks for it straight away, once each time it
//     appears; cancel it and the Unlock button is there;
//   - a plain cover, so the phone's Recent apps picture doesn't show notes. Phones take that picture
//     as the app leaves the screen, before the page hears it's hidden, so on a touch screen the
//     cover goes up the moment the page loses focus (the app switcher opening, but also the
//     notification shade or a permission prompt). Best effort: when the picture is taken is up to
//     the phone. Also for a few seconds while there's no copy of the setting here and the server
//     hasn't answered yet.
//
//   - a card along the bottom, once, after a password sign-in on a device that has never unlocked
//     with the fingerprint, while the lock is on: the lock didn't show (the password just proved who
//     this is), so without it nobody would know the lock was on here. Its Try it now finds out
//     whether this device has the passkey, synced or its own.
//
// The cover alone doesn't make the notes inert: whatever you were typing in still has the cursor
// when you come back from the notification shade. The lock screen does.
//
// Only a fingerprint or the password takes the lock screen away. An answer saying the lock is off
// applies from the next start: a stale or forged "off" must never open a lock that's showing.

import React from 'react';
import { createPortal, flushSync } from 'react-dom';
import {
	AppLockRequestError,
	checkAppLockPassword,
	clearFreshSignIn,
	fetchAppLock,
	fingerprintAvailability,
	hasCachedAppLock,
	isFingerprintPromptOpen,
	isFreshSignIn,
	onAppLockChanged,
	onFingerprintVerified,
	readCachedAppLock,
	readThisDeviceCredentialId,
	rememberThisDevicePasskey,
	shouldAskStraightAway,
	shouldLockOnReturn,
	shouldLockOnStart,
	thisDevicePasskey,
	verifyFingerprint,
	writeCachedAppLock,
	type FingerprintAvailability,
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
 * The card after a password sign-in on a device that has never unlocked with the fingerprint: the
 * lock didn't show, so this says it's on. Once per sign-in; OK closes it for good.
 */
type CardPhase = 'offer' | 'checking' | 'works' | 'missing' | 'closed';

/**
 * How long the plain cover waits for the server when there's no copy of the setting here. Not a
 * network guess: it's how long a person looks at a blank screen before deciding the app is broken,
 * and on two bars the answer can take minutes. It fails open (the notes show), but only on a device
 * that has never seen the lock on, and the answer still locks the app whenever it does arrive.
 */
const COVER_PATIENCE_MS = 8_000;

/** A phone or tablet, where losing focus usually means the app switcher. Not a computer: there it means clicking another window. */
function coversOnFocusLoss(): boolean {
	return typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
}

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
	const [thisDeviceId, setThisDeviceId] = React.useState(() => readThisDeviceCredentialId(userId));
	const [availability, setAvailability] = React.useState<FingerprintAvailability | 'checking'>('checking');
	const [cardPhase, setCardPhase] = React.useState<CardPhase>(() => (freshAtMount ? 'offer' : 'closed'));
	const settingsRef = React.useRef(settings);
	settingsRef.current = settings;
	const hiddenAtRef = React.useRef<number | null>(null);
	// Unlocked by a fingerprint, the password, or a password sign-in, since the lock last showed.
	const unlockedRef = React.useRef(freshAtMount);
	const unlockButtonRef = React.useRef<HTMLButtonElement | null>(null);
	// Whether this showing of the lock has already asked for the fingerprint by itself.
	const askedStraightAwayRef = React.useRef(false);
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
				if (changedUserId !== userId) return;
				setSettings(readCachedAppLock(userId));
				setThisDeviceId(readThisDeviceCredentialId(userId));
			}),
		[userId],
	);

	// Only the card needs this: whether its Try it now could work here at all.
	React.useEffect(() => {
		if (!freshAtMount) return undefined;
		let cancelled = false;
		void fingerprintAvailability().then((result) => {
			if (!cancelled) setAvailability(result);
		});
		return () => {
			cancelled = true;
		};
	}, [freshAtMount]);

	// The lock showing (away too long since signing in) answers the card's question itself.
	React.useEffect(() => {
		if (locked) setCardPhase('closed');
	}, [locked]);

	// A fingerprint that worked restarts the clock on time away: the device's prompt can hide the page
	// while it's up, and a slow finger mustn't unlock only to be locked straight back out.
	React.useEffect(
		() =>
			onFingerprintVerified(() => {
				hiddenAtRef.current = document.visibilityState === 'hidden' ? Date.now() : null;
			}),
		[],
	);

	React.useEffect(() => {
		const lockIsOn = () => settingsRef.current.enabled && settingsRef.current.passkeys.length > 0;
		// flushSync: the cover has to be in the very next frame, which may be the last one the phone
		// draws before it takes the Recent apps picture.
		const cover = () => flushSync(() => setCovered(true));
		const onHidden = () => {
			if (hiddenAtRef.current === null) hiddenAtRef.current = Date.now();
			if (lockIsOn()) cover();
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
		const onBlur = (event: FocusEvent) => {
			// The device's own fingerprint prompt takes the focus too, and that isn't leaving.
			if (event.target !== window || !coversOnFocusLoss() || !lockIsOn() || isFingerprintPromptOpen()) return;
			cover();
		};
		const onFocus = (event: FocusEvent) => {
			if (event.target === window && document.visibilityState === 'visible') setCovered(false);
		};
		document.addEventListener('visibilitychange', onVisibilityChange);
		window.addEventListener('pagehide', onHidden);
		window.addEventListener('blur', onBlur);
		window.addEventListener('focus', onFocus);
		return () => {
			document.removeEventListener('visibilitychange', onVisibilityChange);
			window.removeEventListener('pagehide', onHidden);
			window.removeEventListener('blur', onBlur);
			window.removeEventListener('focus', onFocus);
		};
	}, [showLock]);

	const hidden = locked || covered || awaitingAnswer;
	// The cover on its own is a picture over the notes, not a lock: nothing goes inert, so focus and
	// the cursor survive a trip to the notification shade.
	const notesShut = locked || awaitingAnswer;

	// Everything in <body> but the lock goes inert, including anything added while it shows (a viewer
	// that opens a portal, say). Only attributes set here are put back afterwards.
	React.useEffect(() => {
		if (!notesShut) return undefined;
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
	}, [notesShut]);

	// Keyboard and screen-reader users land on the way out of the lock, not somewhere behind it.
	React.useEffect(() => {
		if (locked && !passwordMode) unlockButtonRef.current?.focus();
	}, [locked, passwordMode]);

	const unlock = React.useCallback(async () => {
		setPhase('checking');
		setMessage(null);
		const credentialId = await verifyFingerprint(settingsRef.current.passkeys);
		if (credentialId) {
			rememberThisDevicePasskey(userId, credentialId);
			unlocked();
		} else {
			setPhase('failed');
			setMessage(t('appLock.failed'));
		}
	}, [t, unlocked, userId]);

	// Asks straight away, once each time the lock appears, as soon as the page has the focus (the
	// browser refuses a prompt from a page that doesn't). Only where this device has unlocked with the
	// fingerprint before: shouldAskStraightAway says why.
	React.useEffect(() => {
		if (!locked) {
			askedStraightAwayRef.current = false;
			return undefined;
		}
		const ask = () => {
			if (askedStraightAwayRef.current) return;
			if (document.visibilityState !== 'visible' || !document.hasFocus()) return;
			if (!shouldAskStraightAway(settingsRef.current, readThisDeviceCredentialId(userId))) return;
			askedStraightAwayRef.current = true;
			void unlock();
		};
		ask();
		window.addEventListener('focus', ask);
		document.addEventListener('visibilitychange', ask);
		return () => {
			window.removeEventListener('focus', ask);
			document.removeEventListener('visibilitychange', ask);
		};
	}, [locked, unlock, userId]);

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

	const tryFromCard = async () => {
		setCardPhase('checking');
		const credentialId = await verifyFingerprint(settingsRef.current.passkeys);
		if (credentialId) rememberThisDevicePasskey(userId, credentialId);
		setCardPhase(credentialId ? 'works' : 'missing');
	};

	const host = hostRef.current;
	if (!host) return null;

	// The card, offered only while the lock is on and this device has never unlocked with it; once it
	// has said something (works, or no passkey here), it stays until OK.
	const cardOffered =
		cardPhase === 'offer' &&
		availability !== 'checking' &&
		shouldLockOnStart(settings, false) &&
		thisDevicePasskey(settings, thisDeviceId) === null;
	if (!hidden) {
		if (!(cardOffered || cardPhase === 'checking' || cardPhase === 'works' || cardPhase === 'missing')) return null;
		const canTry = availability === 'available';
		const cardText =
			cardPhase === 'works'
				? t('appLock.signedInWorks')
				: cardPhase === 'missing'
					? t('appLock.signedInMissing')
					: canTry
						? t('appLock.signedInBody')
						: t('appLock.signedInNoReader');
		return createPortal(
			<div className={styles.card} role="status" aria-labelledby="app-lock-card-title">
				<h2 id="app-lock-card-title" className={styles.cardTitle}>
					{t('appLock.signedInTitle')}
				</h2>
				{/* Same height in every state: the words change, the buttons don't move. */}
				<p className={styles.cardText}>{cardText}</p>
				<div className={styles.cardButtons}>
					{canTry && (cardPhase === 'offer' || cardPhase === 'checking') ? (
						<button type="button" className={styles.cardSecondary} onClick={() => void tryFromCard()} disabled={cardPhase === 'checking'}>
							{cardPhase === 'checking' ? t('appLock.checking') : t('appLock.tryItNow')}
						</button>
					) : null}
					<button type="button" className={styles.cardPrimary} onClick={() => setCardPhase('closed')} disabled={cardPhase === 'checking'}>
						{t('appLock.ok')}
					</button>
				</div>
			</div>,
			host,
		);
	}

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
