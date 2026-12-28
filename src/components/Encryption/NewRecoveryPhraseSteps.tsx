import React from 'react';
import { AppLockRequestError, checkAppLockPassword, rememberThisDevicePasskey, verifyFingerprintWithSecret, type AppLockSettings } from '../../core/appLock';
import { useBackButtonTarget } from '../../core/backButtonLayer';
import { wipe } from '../../core/crypto/bytes';
import { deviceKeyStore } from '../../core/e2ee/keyStore';
import { createRecoveryChangeApi, PairingRequestError, PairingUnreachableError } from '../../core/e2ee/pairingApi';
import { refreshPasskeyCopies } from '../../core/e2ee/passkeyCopiesHere';
import { makeNewRecoveryPhrase, pickUpRecoveryDelivery, RecoveryChangedElsewhereError, RecoveryOutOfDateError } from '../../core/e2ee/recoveryChange';
import { PhraseCheckFields, PhraseClipboardLine, PhraseWords, useRecoveryPhraseToSave } from './recoveryPhraseParts';
import shared from './EncryptedWorkspaceSteps.module.css';
import styles from './NewRecoveryPhraseSteps.module.css';

// A new recovery phrase, from Preferences > Encryption (canvas board 8, decided 2026-12-27). What
// changes, before anything does; the fingerprint (or the password, with the lock off) so someone
// holding your unlocked phone can't quietly make a phrase of their own; then the same two steps as the
// first encrypted workspace: six new words, and two of them typed back. Only once both are right is
// anything sent, and the old phrase stops working (e2ee/recoveryChange.ts does the work).
//
// Cancel or Back at any point before "Make it my phrase" changes nothing, and the words are thrown
// away. The fingerprint's secret is kept only until then, so the passkey that was just touched gets
// its copy under the new key in the same request (no second touch), and is wiped whichever way this
// ends.

type Step = 'what' | 'phrase' | 'check' | 'done';

type Props = {
	t: (key: string) => string;
	userId: string;
	online: boolean;
	lock: AppLockSettings;
	/** What the person's other devices are called, or null when the list couldn't be had. */
	otherDevices: string[] | null;
	/** The person's encrypted workspaces, read when the phrase is sent. */
	workspaceIds: () => readonly string[];
	onClose: (changed: boolean) => void;
};

/** What a failed "Make it my phrase" says, and whether it offers to start again with new words. */
export type NewPhraseFailure = { key: string; startAgain: boolean };

export function describeNewPhraseFailure(error: unknown): NewPhraseFailure {
	if (error instanceof RecoveryChangedElsewhereError) return { key: 'newPhrase.changedElsewhere', startAgain: true };
	if (error instanceof RecoveryOutOfDateError) return { key: 'newPhrase.outOfDate', startAgain: false };
	if (error instanceof PairingRequestError) {
		if (error.code === 'E2EE_WORKSPACES_CHANGED') return { key: 'newPhrase.workspacesChanged', startAgain: false };
		if (error.code === 'E2EE_DEVICES_CHANGED') return { key: 'newPhrase.devicesChanged', startAgain: false };
		return { key: 'newPhrase.refused', startAgain: false };
	}
	// The answer didn't come back (or something broke after sending): it may have gone through, and
	// the same words again find out (makeNewRecoveryPhrase settles a lost answer before anything else).
	if (error instanceof PairingUnreachableError) return { key: 'newPhrase.mayHaveGone', startAgain: false };
	return { key: 'newPhrase.mayHaveGone', startAgain: false };
}

/** How to speak of the person's other devices: by name when there are a few and all have one. */
export type OtherDevices =
	| { kind: 'unknown' }
	| { kind: 'none' }
	| { kind: 'one'; name: string | null }
	| { kind: 'many'; names: string[] | null; count: number };

export function otherDevicesOf(names: readonly string[] | null): OtherDevices {
	if (names === null) return { kind: 'unknown' };
	if (names.length === 0) return { kind: 'none' };
	if (names.length === 1) return { kind: 'one', name: names[0] || null };
	return { kind: 'many', names: names.length <= 3 && names.every(Boolean) ? [...names] : null, count: names.length };
}

function fill(text: string, values: Record<string, string>): string {
	return Object.entries(values).reduce((out, [key, value]) => out.split(`{${key}}`).join(value), text);
}

export function NewRecoveryPhraseSteps(props: Props): React.JSX.Element {
	const { t } = props;
	const phrase = useRecoveryPhraseToSave();
	const [step, setStep] = React.useState<Step>('what');
	const fingerprintPasskeys = props.lock.enabled ? props.lock.passkeys : [];
	const [way, setWay] = React.useState<'fingerprint' | 'password'>(fingerprintPasskeys.length > 0 ? 'fingerprint' : 'password');
	const [password, setPassword] = React.useState('');
	const [asking, setAsking] = React.useState(false);
	// A locale key, so the line can tell which one it is (the fingerprint's offers the password).
	const [whatMessage, setWhatMessage] = React.useState<string | null>(null);
	const [allowed, setAllowed] = React.useState(false);
	const [making, setMaking] = React.useState(false);
	const [failure, setFailure] = React.useState<NewPhraseFailure | null>(null);
	const [passkeyCopied, setPasskeyCopied] = React.useState(false);

	// The touched passkey's secret, until the phrase is sent or this closes.
	const passkeyRef = React.useRef<{ credentialId: string; prfSecret: Uint8Array } | null>(null);
	const mountedRef = React.useRef(true);
	const dropPasskey = React.useCallback(() => {
		if (passkeyRef.current) wipe(passkeyRef.current.prfSecret);
		passkeyRef.current = null;
	}, []);
	React.useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			dropPasskey();
		};
	}, [dropPasskey]);

	const close = React.useCallback((changed: boolean) => {
		dropPasskey();
		props.onClose(changed);
	}, [dropPasskey, props]);

	const backAction = step === 'phrase' ? () => setStep('what') : step === 'check' ? () => setStep('phrase') : step === 'done' ? () => close(true) : () => close(false);
	useBackButtonTarget(backAction, asking || making);

	const toWords = () => {
		phrase.ensure();
		setStep('phrase');
	};

	// After the fingerprint or password: a device holding a key from before a phrase changed elsewhere
	// mustn't show words it can't make the phrase (they'd be saved, then mean nothing).
	const checkThisDeviceIsCurrent = async () => {
		try {
			const picked = await pickUpRecoveryDelivery({ store: deviceKeyStore(), api: createRecoveryChangeApi(), userId: props.userId });
			if (!mountedRef.current) return;
			if (picked === 'no-delivery') return void setWhatMessage('newPhrase.outOfDate');
			if (picked === 'no-keys') return void setWhatMessage('newPhrase.noKeys');
			setAllowed(true);
			toWords();
		} catch {
			if (mountedRef.current) setWhatMessage('newPhrase.unreachable');
		}
	};

	const continueWithFingerprint = () => {
		if (allowed) return toWords();
		setWhatMessage(null);
		setAsking(true);
		// Called straight from the tap, nothing awaited first: some browsers refuse a prompt otherwise.
		void verifyFingerprintWithSecret(fingerprintPasskeys).then(async (answer) => {
			if (!mountedRef.current) {
				answer?.prfSecret?.fill(0);
				return;
			}
			if (!answer) {
				setAsking(false);
				setWhatMessage('newPhrase.fingerprintFailed');
				return;
			}
			rememberThisDevicePasskey(props.userId, answer.credentialId);
			dropPasskey();
			passkeyRef.current = answer.prfSecret ? { credentialId: answer.credentialId, prfSecret: answer.prfSecret } : null;
			await checkThisDeviceIsCurrent();
			if (mountedRef.current) setAsking(false);
		});
	};

	const continueWithPassword = async () => {
		if (allowed) return toWords();
		setWhatMessage(null);
		setAsking(true);
		try {
			await checkAppLockPassword(password);
		} catch (error) {
			const code = error instanceof AppLockRequestError ? error.code : '';
			if (mountedRef.current) {
				setAsking(false);
				setWhatMessage(code === 'PASSWORD_WRONG' ? 'appLock.passwordWrong' : code === 'TOO_MANY_REQUESTS' ? 'appLock.passwordTooMany' : code === 'OFFLINE' ? 'newPhrase.unreachable' : 'appLock.passwordFailed');
			}
			return;
		}
		if (!mountedRef.current) return;
		setPassword('');
		await checkThisDeviceIsCurrent();
		if (mountedRef.current) setAsking(false);
	};

	const make = async () => {
		if (!phrase.allRight || making) return;
		setMaking(true);
		setFailure(null);
		// Its own copy of the secret: closing Preferences meanwhile wipes the held one, and the change
		// carries on without the screen, so it mustn't be wiped while it's still being sealed with.
		const held = passkeyRef.current;
		const passkey = held ? { credentialId: held.credentialId, prfSecret: new Uint8Array(held.prfSecret) } : null;
		try {
			await makeNewRecoveryPhrase({ store: deviceKeyStore(), api: createRecoveryChangeApi(), userId: props.userId, words: phrase.words, workspaceIds: props.workspaceIds(), passkey });
			// Every other passkey's copy went with the old key: the lists say so from here on.
			void refreshPasskeyCopies(props.userId).catch(() => undefined);
			if (!mountedRef.current) return;
			setPasskeyCopied(Boolean(passkey));
			dropPasskey();
			setStep('done');
		} catch (error) {
			if (mountedRef.current) setFailure(describeNewPhraseFailure(error));
		} finally {
			if (passkey) wipe(passkey.prfSecret);
			if (mountedRef.current) setMaking(false);
		}
	};

	const startAgain = () => {
		// These words never became anyone's phrase; new ones, so nobody keeps the wrong ones.
		setFailure(null);
		phrase.remake();
		setStep('phrase');
	};

	const point = (title: string, body: string) => (
		<div className={shared.point}>
			<h4 className={shared.pointTitle}>{title}</h4>
			<p className={shared.pointBody}>{body}</p>
		</div>
	);
	const stepLabel = (n: number) => <p className={shared.stepLabel}>{fill(t('encrypt.stepOf'), { step: String(n), total: '2' })}</p>;

	const others = otherDevicesOf(props.otherDevices);
	const devicesLine = others.kind === 'unknown'
		? t('newPhrase.devicesUnknown')
		: others.kind === 'none'
			? t('newPhrase.devicesNone')
			: others.kind === 'one'
				? (others.name ? fill(t('newPhrase.devicesOne'), { device: others.name }) : t('newPhrase.devicesOneUnnamed'))
				: others.names
					? fill(t('newPhrase.devicesMany'), { devices: others.names.join(', ') })
					: fill(t('newPhrase.devicesCount'), { count: String(others.count) });
	const hasFingerprint = fingerprintPasskeys.length > 0;

	if (step === 'what') {
		const usePassword = way === 'password';
		const canContinue = props.online && !asking && (allowed || !usePassword || password.length > 0);
		const status = !props.online
			? t('newPhrase.needsConnection')
			: whatMessage ? t(whatMessage) : (allowed ? '' : usePassword ? t('newPhrase.asksPassword') : t('newPhrase.asksFingerprint'));
		return (
			<form
				className={shared.screen}
				onSubmit={(event) => {
					event.preventDefault();
					if (!canContinue) return;
					if (usePassword) void continueWithPassword();
					else continueWithFingerprint();
				}}
			>
				<h3 className={shared.title}>{t('newPhrase.whatTitle')}</h3>
				{point(t('newPhrase.oldStopsTitle'), t('newPhrase.oldStopsBody'))}
				{point(t('newPhrase.devicesTitle'), devicesLine)}
				{hasFingerprint ? point(t('newPhrase.fingerprintTitle'), t('newPhrase.fingerprintBody')) : null}
				<div className={styles.limit}>
					<p className={styles.limitTitle}>{t('newPhrase.limitTitle')}</p>
					<p className={styles.limitBody}>{t('newPhrase.limitBody')}</p>
				</div>
				{usePassword && !allowed ? (
					<div className={styles.passwordField}>
						<label htmlFor="new-phrase-password" className={shared.fieldLabel}>{t('appLock.passwordLabel')}</label>
						<input
							id="new-phrase-password"
							className={styles.passwordInput}
							type="password"
							autoComplete="current-password"
							value={password}
							onChange={(event) => setPassword(event.target.value)}
							disabled={asking || !props.online}
						/>
					</div>
				) : null}
				{/* Kept in place whatever it says, so Continue never moves. */}
				<p className={shared.statusLine} role="status">
					{status}
					{!usePassword && whatMessage === 'newPhrase.fingerprintFailed' ? (
						<>
							{' '}
							<button type="button" className={shared.inlineLink} onClick={() => { setWay('password'); setWhatMessage(null); }}>
								{t('appLock.usePassword')}
							</button>
						</>
					) : null}
				</p>
				<div className={shared.buttons}>
					<button type="button" className={shared.secondaryButton} onClick={() => close(false)} disabled={asking}>
						{t('common.cancel')}
					</button>
					<button type="submit" className={shared.primaryButton} disabled={!canContinue}>
						{asking ? t('newPhrase.checking') : t('encrypt.continue')}
					</button>
				</div>
			</form>
		);
	}

	if (step === 'phrase') {
		return (
			<div className={shared.screen}>
				{stepLabel(1)}
				<h3 className={shared.title}>{t('newPhrase.phraseTitle')}</h3>
				<p className={shared.pointBody}>{t('newPhrase.phraseBody')}</p>
				<PhraseWords t={t} phrase={phrase} copiedText={t('newPhrase.copied')} />
				<div className={shared.buttons}>
					<button type="button" className={shared.secondaryButton} onClick={() => setStep('what')}>
						{t('encrypt.back')}
					</button>
					<button
						type="button"
						className={shared.primaryButton}
						onClick={() => {
							phrase.saved();
							setStep('check');
						}}
					>
						{t('encrypt.saved')}
					</button>
				</div>
			</div>
		);
	}

	if (step === 'check') {
		return (
			<form
				className={shared.screen}
				onSubmit={(event) => {
					event.preventDefault();
					void make();
				}}
			>
				{stepLabel(2)}
				<h3 className={shared.title}>{t('encrypt.checkTitle')}</h3>
				<PhraseClipboardLine t={t} phrase={phrase} />
				<p className={shared.pointBody}>{t('encrypt.checkBody')}</p>
				<PhraseCheckFields t={t} phrase={phrase} disabled={making} idPrefix="new-phrase-check-word" />
				{/* Kept in place, so the buttons don't move when an answer arrives. */}
				<p className={shared.statusLine} role={failure ? 'alert' : 'status'}>
					{failure ? t(failure.key) : props.online ? '' : t('encryptionPrefs.phraseNeedsConnection')}
					{failure?.startAgain ? (
						<>
							{' '}
							<button type="button" className={shared.inlineLink} onClick={startAgain}>
								{t('newPhrase.startAgain')}
							</button>
						</>
					) : null}
				</p>
				<div className={shared.buttons}>
					<button type="button" className={shared.secondaryButton} onClick={() => setStep('phrase')} disabled={making}>
						{t('encrypt.back')}
					</button>
					<button type="submit" className={shared.primaryButton} disabled={!phrase.allRight || making || !props.online || failure?.startAgain === true}>
						{making ? t('newPhrase.making') : t('newPhrase.make')}
					</button>
				</div>
			</form>
		);
	}

	// step === 'done'
	return (
		<div className={shared.screen}>
			<h3 className={shared.title}>{t('newPhrase.doneTitle')}</h3>
			{point(t('newPhrase.oldGoneTitle'), t('newPhrase.oldGoneBody'))}
			{others.kind === 'one'
				? point(others.name ?? t('newPhrase.otherDeviceTitle'), t('newPhrase.doneDevicesOne'))
				: others.kind === 'many'
					? point(others.names ? others.names.join(', ') : t('newPhrase.otherDevicesTitle'), t('newPhrase.doneDevicesMany'))
					: others.kind === 'unknown'
						? point(t('newPhrase.otherDevicesTitle'), t('newPhrase.doneDevicesMany'))
						: null}
			{hasFingerprint ? point(t('newPhrase.doneFingerprintTitle'), passkeyCopied ? t('newPhrase.doneFingerprintCopied') : t('newPhrase.doneFingerprintLater')) : null}
			<div className={shared.buttons}>
				<button type="button" className={shared.primaryButton} onClick={() => close(true)}>
					{t('newPhrase.done')}
				</button>
			</div>
		</div>
	);
}
