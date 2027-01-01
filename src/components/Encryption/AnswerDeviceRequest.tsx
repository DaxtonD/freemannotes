import React from 'react';
import { AppLockRequestError, checkAppLockPassword, rememberThisDevicePasskey, verifyFingerprint, type AppLockSettings } from '../../core/appLock';
import { useBodyScrollLock } from '../../core/useBodyScrollLock';
import { toHex } from '../../core/crypto/bytes';
import { deviceKeyStore } from '../../core/e2ee/keyStore';
import { abortPairing, createRecoveryChangeApi, type PairingRequest } from '../../core/e2ee/pairingApi';
import { HolderFlow, type HolderState } from '../../core/e2ee/pairingFlow';
import { pickUpRecoveryDelivery } from '../../core/e2ee/recoveryChange';
import { deviceKeyIdHere } from '../../core/e2ee/workspaceKeys';
import { SasPicture, sasPictureNameKey } from './sasPictures';
import { DeviceCheckShell, fill, timeOf, useFlowSnapshot, useWakeOnPairingNews } from './deviceCheckShared';
import styles from './DeviceCheck.module.css';

// Answering another of your devices' request for your keys (canvas boards "How your phone hears
// about it" and "How it ends"). First the question, asked before anything is sent: is this yours?
// Then the seven pictures, one at a time, four to choose from, each one on the other screen or not.
// The asking device's name is its own description, never proof (anyone signed in as you could pick
// it), so it's shown as "It calls itself"; the pictures are the proof.
//
// "It's mine" takes the fingerprint first, or the password when the lock is off (plan decision 60,
// attack review M4), as making a new recovery phrase does. The pictures prove the two screens belong
// together, not who is holding this one: somebody with your unlocked phone could start a request on
// their own computer and answer it here. Nothing is sent before the check passes.

type Props = {
	t: (key: string) => string;
	userId: string;
	request: PairingRequest;
	/** This person's fingerprint lock: its passkeys are the fingerprint asked for; off means the password. */
	lock: AppLockSettings;
	onClose: () => void;
	/** Signs out every other device of this account (the existing Preferences action). */
	onSignOutOthers: () => Promise<boolean>;
	/** Opens the account window, where the password is changed. */
	onChangePassword: () => void;
};

const HOLDER_ENDINGS: Record<string, string> = {
	mismatch: 'deviceCheck.endMismatchHolder',
	cancelled: 'deviceCheck.endCancelled',
	'ended-elsewhere': 'deviceCheck.endElsewhereHolder',
	taken: 'deviceCheck.endTaken',
	'not-me': 'deviceCheck.endElsewhereHolder',
	gone: 'deviceCheck.endGoneHolder',
	failed: 'deviceCheck.endFailedHolder',
};

// A double tap must not answer two rounds: the next round's options appear under the same finger.
// This is the "that was one tap, not two" kind of window (CLAUDE.md's ghost-click case), a human
// duration that doesn't depend on the network.
const ROUND_SETTLE_MS = 400;

type ConfirmDeps = {
	verifyFingerprint: typeof verifyFingerprint;
	checkPassword: typeof checkAppLockPassword;
	rememberPasskey: typeof rememberThisDevicePasskey;
};
const REAL_CONFIRM: ConfirmDeps = { verifyFingerprint, checkPassword: checkAppLockPassword, rememberPasskey: rememberThisDevicePasskey };

/**
 * The fingerprint, or the password, before "It's mine" goes any further. The fingerprint prompt is
 * started before anything is awaited (some browsers refuse a prompt that isn't straight from the tap).
 * `messageKey` is what to show when it didn't pass; nothing has been sent then.
 */
export async function confirmItsYou(
	args: { way: 'fingerprint' | 'password'; passkeys: AppLockSettings['passkeys']; password: string; userId: string },
	deps: ConfirmDeps = REAL_CONFIRM,
): Promise<{ ok: true } | { ok: false; messageKey: string }> {
	if (args.way === 'fingerprint') {
		const credentialId = args.passkeys.length > 0 ? await deps.verifyFingerprint(args.passkeys) : null;
		if (!credentialId) return { ok: false, messageKey: 'deviceCheck.answerFingerprintFailed' };
		deps.rememberPasskey(args.userId, credentialId);
		return { ok: true };
	}
	if (!args.password) return { ok: false, messageKey: 'appLock.passwordWrong' };
	try {
		await deps.checkPassword(args.password);
		return { ok: true };
	} catch (error) {
		const code = error instanceof AppLockRequestError ? error.code : '';
		return { ok: false, messageKey: code === 'PASSWORD_WRONG' ? 'appLock.passwordWrong' : code === 'TOO_MANY_REQUESTS' ? 'appLock.passwordTooMany' : 'appLock.passwordFailed' };
	}
}

export function AnswerDeviceRequest(props: Props): React.JSX.Element {
	const { t, request } = props;
	useBodyScrollLock(true, { disableTouchAction: false });
	const [phase, setPhase] = React.useState<'question' | 'flow' | 'not-me'>('question');
	const [flow, setFlow] = React.useState<HolderFlow | null>(null);
	const [noKeys, setNoKeys] = React.useState(false);
	const fingerprintPasskeys = props.lock.enabled ? props.lock.passkeys : [];
	const [way, setWay] = React.useState<'fingerprint' | 'password'>(fingerprintPasskeys.length > 0 ? 'fingerprint' : 'password');
	const [password, setPassword] = React.useState('');
	const [checking, setChecking] = React.useState(false);
	// A locale key: why the check didn't let this go on.
	const [checkMessage, setCheckMessage] = React.useState<string | null>(null);
	const mountedRef = React.useRef(true);
	React.useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
		};
	}, []);
	const snapshot = useFlowSnapshot<HolderState>(flow);
	const state = snapshot?.state ?? null;
	const unreachable = Boolean(snapshot?.unreachable);
	const roundShownAt = React.useRef(0);
	const round = state?.stage === 'choosing' ? state.round : -1;
	React.useEffect(() => {
		if (round >= 0) roundShownAt.current = performance.now();
	}, [round]);

	// Leaving mid-check ends it for both devices.
	React.useEffect(() => () => {
		if (flow && flow.isOpen) void flow.cancel();
	}, [flow]);

	useWakeOnPairingNews(flow !== null, () => void flow?.wake());

	const name = request.label.trim();
	const otherName = name || t('deviceCheck.theOtherDevice');

	// Only once the fingerprint or password has passed.
	const startCheck = async () => {
		const keyId = await deviceKeyIdHere(deviceKeyStore(), props.userId).catch(() => null);
		if (!mountedRef.current) return;
		if (!keyId) {
			setNoKeys(true);
			return;
		}
		// What this device hands over has to be the current key: a new phrase made on another device is
		// picked up first. If that fails the check carries on, and a stale key would be refused by the
		// other device (its first step opens the server's current identity with it).
		await pickUpRecoveryDelivery({ store: deviceKeyStore(), api: createRecoveryChangeApi(), userId: props.userId }).catch((error) => console.warn('[e2ee] could not check for a newer recovery key before answering', error));
		if (!mountedRef.current) return;
		const next = new HolderFlow({ userId: props.userId, deviceKeyId: toHex(keyId), store: deviceKeyStore() });
		setFlow(next);
		setPhase('flow');
		void next.start(request.sessionId);
	};

	const itsMine = () => {
		if (checking) return;
		setNoKeys(false);
		setCheckMessage(null);
		setChecking(true);
		const usedPassword = way === 'password';
		// Called straight from the tap: confirmItsYou asks for the fingerprint before it awaits anything.
		void confirmItsYou({ way, passkeys: fingerprintPasskeys, password, userId: props.userId }).then(async (answer) => {
			if (!mountedRef.current) return;
			if (!answer.ok) {
				setChecking(false);
				setCheckMessage(answer.messageKey);
				return;
			}
			if (usedPassword) setPassword('');
			await startCheck();
			if (mountedRef.current) setChecking(false);
		});
	};

	const notMe = () => {
		setPhase('not-me');
		// Nothing has been sent; this just takes the request off every device's bell.
		void abortPairing(request.sessionId, undefined, 'not-me').catch(() => undefined);
	};

	if (phase === 'not-me') return <NotMe t={t} onClose={props.onClose} onSignOutOthers={props.onSignOutOthers} onChangePassword={props.onChangePassword} />;

	if (phase === 'question') {
		const usePassword = way === 'password';
		const canAnswer = !checking && (!usePassword || password.length > 0);
		const problem = noKeys ? t('deviceCheck.endFailedHolder') : checkMessage ? t(checkMessage) : '';
		return (
			<DeviceCheckShell
				narrow
				title={t('deviceCheck.answerTitle')}
				closeLabel={t('common.close')}
				onClose={props.onClose}
				closeDisabled={checking}
				footer={(
					<>
						<button type="button" className={styles.secondaryButton} onClick={notMe} disabled={checking}>{t('deviceCheck.notMe')}</button>
						<button type="button" className={styles.primaryButton} onClick={itsMine} disabled={!canAnswer}>
							{checking ? t('newPhrase.checking') : t('deviceCheck.itsMine')}
						</button>
					</>
				)}
			>
				<h3 className={styles.title}>{t('deviceCheck.questionTitle')}</h3>
				<p className={styles.lead}>{t('deviceCheck.questionLead')}</p>
				<dl className={styles.facts}>
					<div className={styles.fact}><dt>{t('deviceCheck.callsItself')}</dt><dd>{name || t('deviceCheck.noName')}</dd></div>
					<div className={styles.fact}><dt>{t('deviceCheck.askedAt')}</dt><dd>{timeOf(request.createdAt)}</dd></div>
				</dl>
				<p className={styles.lead}>{t('deviceCheck.questionGoOn')}</p>
				<p className={styles.note}>{t('deviceCheck.questionCoached')}</p>
				{usePassword ? (
					<div className={styles.wordField}>
						<label htmlFor="answer-request-password" className={styles.wordLabel}>{t('appLock.passwordLabel')}</label>
						<input
							id="answer-request-password"
							className={styles.wordInput}
							type="password"
							autoComplete="current-password"
							value={password}
							onChange={(event) => setPassword(event.target.value)}
							onKeyDown={(event) => {
								if (event.key !== 'Enter') return;
								event.preventDefault();
								if (canAnswer) itsMine();
							}}
							disabled={checking}
						/>
					</div>
				) : null}
				{/* Always there, so the buttons below never move: what "It's mine" will ask for. */}
				<p className={styles.note}>{usePassword ? t('deviceCheck.answerAsksPassword') : t('deviceCheck.answerAsksFingerprint')}</p>
				<p className={styles.errorLine} aria-live="polite">
					{problem}
					{!usePassword && checkMessage === 'deviceCheck.answerFingerprintFailed' ? (
						<>
							{' '}
							<button type="button" className={styles.linkButton} onClick={() => { setWay('password'); setCheckMessage(null); }}>
								{t('appLock.usePassword')}
							</button>
						</>
					) : null}
					{usePassword && fingerprintPasskeys.length > 0 && !checking ? (
						<>
							{problem ? ' ' : null}
							<button type="button" className={styles.linkButton} onClick={() => { setWay('fingerprint'); setCheckMessage(null); setPassword(''); }}>
								{t('appLock.useFingerprint')}
							</button>
						</>
					) : null}
				</p>
			</DeviceCheckShell>
		);
	}

	const cancel = () => {
		void flow?.cancel();
		props.onClose();
	};

	if (state?.stage === 'ended') {
		return (
			<DeviceCheckShell
				narrow
				title={t('deviceCheck.answerTitle')}
				closeLabel={t('common.close')}
				onClose={props.onClose}
				footer={<button type="button" className={styles.primaryButton} onClick={props.onClose}>{t('common.close')}</button>}
			>
				<h3 className={styles.title}>{state.reason === 'taken' ? t('deviceCheck.endTakenTitle') : t('deviceCheck.endTitle')}</h3>
				<p className={styles.lead}>{t(HOLDER_ENDINGS[state.reason] || HOLDER_ENDINGS.failed)}</p>
			</DeviceCheckShell>
		);
	}

	if (state?.stage === 'done') {
		return (
			<DeviceCheckShell
				narrow
				title={t('deviceCheck.answerTitle')}
				closeLabel={t('common.close')}
				onClose={props.onClose}
				footer={<button type="button" className={styles.primaryButton} onClick={props.onClose}>{t('common.done')}</button>}
			>
				<h3 className={styles.title}>{name ? fill(t('deviceCheck.answerDoneTitle'), { name }) : t('deviceCheck.answerDoneTitleUnnamed')}</h3>
				<p className={styles.lead}>{t('deviceCheck.answerDoneBody')}</p>
			</DeviceCheckShell>
		);
	}

	if (state?.stage === 'choosing') {
		const choose = (choice: number | 'none') => {
			if (performance.now() - roundShownAt.current < ROUND_SETTLE_MS) return;
			void flow?.answer(choice);
		};
		const number = String(state.round + 1);
		return (
			<DeviceCheckShell narrow title={t('deviceCheck.answerTitle')} closeLabel={t('common.cancel')} onClose={cancel}>
				<p className={styles.stepLabel}>
					{name
						? fill(t('deviceCheck.roundLabel'), { name, n: number, total: String(state.total) })
						: fill(t('deviceCheck.roundLabelUnnamed'), { n: number, total: String(state.total) })}
				</p>
				<div className={styles.dots} aria-hidden="true">
					{Array.from({ length: state.total }, (_, index) => (
						<span key={index} className={`${styles.dot} ${index < state.round ? styles.dotDone : ''} ${index === state.round ? styles.dotNow : ''}`} />
					))}
				</div>
				<h3 className={styles.title}>{fill(t('deviceCheck.roundQuestion'), { n: number })}</h3>
				<div className={styles.options}>
					{state.options.map((index) => {
						const pictureName = t(sasPictureNameKey(index));
						return (
							<button key={index} type="button" className={styles.option} onClick={() => choose(index)}>
								<SasPicture index={index} label={pictureName} size={64} />
								<span>{pictureName}</span>
							</button>
						);
					})}
				</div>
				<button type="button" className={styles.secondaryButton} onClick={() => choose('none')}>{t('deviceCheck.noneOfThese')}</button>
				<p className={styles.note}>{t('deviceCheck.noneHint')}</p>
				<p className={styles.status} aria-live="polite">{unreachable ? t('deviceCheck.unreachable') : ''}</p>
			</DeviceCheckShell>
		);
	}

	if (state?.stage === 'sending') {
		return (
			<DeviceCheckShell narrow title={t('deviceCheck.answerTitle')} closeLabel={t('common.cancel')} onClose={cancel}>
				<h3 className={styles.title}>{t('deviceCheck.allMatchTitle')}</h3>
				<p className={styles.lead}>{fill(t('deviceCheck.allMatchBody'), { button: t('deviceCheck.confirmButton'), name: otherName })}</p>
				<p className={styles.status} aria-live="polite">{unreachable ? t('deviceCheck.unreachable') : t('deviceCheck.waitingForOther')}</p>
			</DeviceCheckShell>
		);
	}

	// Answered; the pictures are on their way.
	return (
		<DeviceCheckShell narrow title={t('deviceCheck.answerTitle')} closeLabel={t('common.cancel')} onClose={cancel}>
			<h3 className={styles.title}>{t('deviceCheck.gettingPicturesTitle')}</h3>
			<p className={styles.status} aria-live="polite">{unreachable ? t('deviceCheck.unreachable') : t('deviceCheck.gettingPictures')}</p>
		</DeviceCheckShell>
	);
}

function NotMe(props: { t: (key: string) => string; onClose: () => void; onSignOutOthers: () => Promise<boolean>; onChangePassword: () => void }): React.JSX.Element {
	const { t } = props;
	const [signOut, setSignOut] = React.useState<'idle' | 'busy' | 'done' | 'failed'>('idle');
	const run = async () => {
		setSignOut('busy');
		setSignOut((await props.onSignOutOthers().catch(() => false)) ? 'done' : 'failed');
	};
	const line = signOut === 'done' ? t('prefs.signOutOthersDone') : signOut === 'failed' ? t('prefs.signOutOthersFailed') : '';
	return (
		<DeviceCheckShell
			narrow
			title={t('deviceCheck.answerTitle')}
			closeLabel={t('common.close')}
			onClose={props.onClose}
			footer={<button type="button" className={styles.primaryButton} onClick={props.onClose}>{t('common.done')}</button>}
		>
			<h3 className={styles.title}>{t('deviceCheck.notMeTitle')}</h3>
			<p className={styles.lead}>{t('deviceCheck.notMeBody')}</p>
			<div className={styles.stack}>
				<button type="button" className={styles.secondaryButton} onClick={props.onChangePassword}>{t('deviceCheck.changePassword')}</button>
				<button type="button" className={styles.secondaryButton} onClick={() => void run()} disabled={signOut === 'busy' || signOut === 'done'}>
					{signOut === 'busy' ? t('common.loading') : t('prefs.signOutOthersButton')}
				</button>
				<p className={styles.errorLine} style={signOut === 'done' ? { color: 'var(--color-text)' } : undefined} aria-live="polite">{line}</p>
			</div>
			<p className={styles.note}>{t('deviceCheck.notMeForgot')}</p>
		</DeviceCheckShell>
	);
}
