import React from 'react';
import { useBackButtonTarget } from '../../core/backButtonLayer';
import { requestSetupGrant } from '../../core/e2ee/encryptedWorkspaceApi';
import { setupGrantProblemKey } from './EncryptedWorkspaceSteps';
import { PhraseCheckFields, PhraseClipboardLine, PhraseWords, useRecoveryPhraseToSave } from './recoveryPhraseParts';
import { DeviceCheckShell, fill } from './deviceCheckShared';
import styles from './EncryptedWorkspaceSteps.module.css';

// Setting up encryption to join someone else's encrypted workspace (canvas board 12, screen 3; plan
// decision 66): the same three steps as making your first one (board 10), with Join in place of Make.
// The account's password first (a stolen sign-in mustn't set up someone's encryption), then the
// recovery phrase, then two of its words typed back. The hook does the joining itself
// (usePersonChecks: prepareJoinSetup, then POST /api/e2ee/setup).
//
// Every line that can change has its space kept, so nothing under it moves when it appears.

type Step = 'password' | 'phrase' | 'check';

type Props = {
	t: (key: string) => string;
	/** The workspace being joined. */
	name: string;
	online: boolean;
	/** "Making keys…" (a second or two), then "Joining {name}…". */
	joining: null | 'keys' | 'joining';
	/** Why the last Join didn't go through: no connection, the pass ran out, or any other locale key. */
	problem: null | 'connection' | 'password' | string;
	onCancel: () => void;
	onJoin: (phraseWords: string[], grant: string) => void;
	/** For tests: how the password becomes a pass. */
	requestGrant?: (password: string) => Promise<{ grant: string }>;
};

export function JoinEncryptionSteps(props: Props): React.JSX.Element {
	const { t } = props;
	const name = props.name.trim() || t('workspace.unnamed');
	const [step, setStep] = React.useState<Step>('password');
	const phrase = useRecoveryPhraseToSave();
	const [password, setPassword] = React.useState('');
	const [grant, setGrant] = React.useState<string | null>(null);
	const [asking, setAsking] = React.useState(false);
	const [grantProblem, setGrantProblem] = React.useState<string | null>(null);
	const mountedRef = React.useRef(true);
	React.useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
		};
	}, []);
	const busy = props.joining !== null || asking;

	const askGrant = async (): Promise<string | null> => {
		setAsking(true);
		setGrantProblem(null);
		try {
			const answer = await (props.requestGrant ?? requestSetupGrant)(password);
			if (!mountedRef.current) return null;
			setGrant(answer.grant);
			setPassword('');
			return answer.grant;
		} catch (error) {
			if (mountedRef.current) setGrantProblem(setupGrantProblemKey(error));
			return null;
		} finally {
			if (mountedRef.current) setAsking(false);
		}
	};

	const backAction = step === 'phrase' ? () => setStep('password') : step === 'check' ? () => setStep('phrase') : props.onCancel;
	useBackButtonTarget(backAction, busy);

	const stepLabel = (n: number) => <p className={styles.stepLabel}>{fill(t('encrypt.stepOf'), { step: String(n), total: '3' })}</p>;
	const point = (title: string, body: string) => (
		<div className={styles.point}>
			<h4 className={styles.pointTitle}>{title}</h4>
			<p className={styles.pointBody}>{body}</p>
		</div>
	);

	let body: React.ReactNode;
	if (step === 'password') {
		const canContinue = props.online && password.length > 0 && !busy;
		const go = () => {
			if (!canContinue) return;
			void askGrant().then((given) => {
				if (!given) return;
				phrase.ensure();
				setStep('phrase');
			});
		};
		body = (
			<form className={styles.screen} onSubmit={(event) => { event.preventDefault(); go(); }}>
				{stepLabel(1)}
				<h3 className={styles.title}>{t('checkIn.setUpFirstTitle')}</h3>
				<p className={styles.pointBody}>{fill(t('checkIn.setUpFirstBody'), { name })}</p>
				<p className={styles.pointBody}>{t('checkIn.onePhrase')}</p>
				<p className={styles.note}>{t('checkIn.passwordLead')}</p>
				<div className={styles.checkField}>
					<label htmlFor="join-encryption-password" className={styles.fieldLabel}>{t('appLock.passwordLabel')}</label>
					<input
						id="join-encryption-password"
						className={styles.wordInput}
						type="password"
						autoComplete="current-password"
						value={password}
						onChange={(event) => setPassword(event.target.value)}
						disabled={busy}
					/>
				</div>
				<p className={styles.statusLine} role="status">{!props.online ? t('checkIn.offline') : grantProblem ? t(grantProblem) : ''}</p>
				<div className={styles.buttons}>
					<button type="button" className={styles.secondaryButton} onClick={props.onCancel} disabled={busy}>{t('checkIn.cancel')}</button>
					<button type="submit" className={styles.primaryButton} disabled={!canContinue}>{t('encrypt.continue')}</button>
				</div>
			</form>
		);
	} else if (step === 'phrase') {
		body = (
			<div className={styles.screen}>
				{stepLabel(2)}
				<h3 className={styles.title}>{t('encrypt.phraseTitle')}</h3>
				<p className={styles.pointBody}>{t('encrypt.phraseBody')}</p>
				<PhraseWords t={t} phrase={phrase} />
				{point(t('encrypt.keepTitle'), t('encrypt.keepBody'))}
				<p className={styles.note}>{t('encrypt.lastLook')}</p>
				<div className={styles.buttons}>
					<button type="button" className={styles.secondaryButton} onClick={() => setStep('password')}>{t('encrypt.back')}</button>
					<button type="button" className={styles.primaryButton} onClick={() => { phrase.saved(); setStep('check'); }}>{t('encrypt.saved')}</button>
				</div>
			</div>
		);
	} else {
		const passwordAgain = props.problem === 'password';
		const noConnection = props.problem === 'connection' || !props.online;
		const canJoin = phrase.allRight && !busy && !noConnection && (!passwordAgain || password.length > 0);
		const join = () => {
			if (!canJoin) return;
			if (passwordAgain || !grant) {
				void askGrant().then((given) => { if (given) props.onJoin(phrase.words, given); });
				return;
			}
			props.onJoin(phrase.words, grant);
		};
		const line = noConnection
			? t('checkIn.joinNeedsConnection')
			: passwordAgain
				? (grantProblem ? t(grantProblem) : t('encrypt.passwordAgain'))
				: props.problem
					? t(props.problem)
					: '';
		body = (
			<form className={styles.screen} onSubmit={(event) => { event.preventDefault(); join(); }}>
				{stepLabel(3)}
				<h3 className={styles.title}>{t('encrypt.checkTitle')}</h3>
				<PhraseClipboardLine t={t} phrase={phrase} />
				<p className={styles.pointBody}>{t('encrypt.checkBody')}</p>
				<PhraseCheckFields t={t} phrase={phrase} disabled={busy} idPrefix="join-check-word" />
				<p className={styles.note}>
					{t('encrypt.cantFind')}{' '}
					<button type="button" className={styles.inlineLink} onClick={() => setStep('phrase')} disabled={busy}>{t('encrypt.backToWords')}</button>{' '}
					{t('encrypt.sameSix')}
				</p>
				{point(t('encrypt.nextTitle'), fill(t('checkIn.nextBody'), { name }))}
				{passwordAgain ? (
					<div className={styles.checkField}>
						<label htmlFor="join-encryption-password-again" className={styles.fieldLabel}>{t('appLock.passwordLabel')}</label>
						<input
							id="join-encryption-password-again"
							className={styles.wordInput}
							type="password"
							autoComplete="current-password"
							value={password}
							onChange={(event) => setPassword(event.target.value)}
							disabled={busy}
						/>
					</div>
				) : null}
				<p className={styles.statusLine} role="status">{line}</p>
				<div className={styles.buttons}>
					<button type="button" className={styles.secondaryButton} onClick={() => setStep('phrase')} disabled={busy}>{t('encrypt.back')}</button>
					<button type="submit" className={styles.primaryButton} disabled={!canJoin}>
						{props.joining === 'keys' ? t('encrypt.makingKeys') : props.joining === 'joining' ? fill(t('checkIn.joining'), { name }) : fill(t('checkIn.join'), { name })}
					</button>
				</div>
			</form>
		);
	}

	return (
		<DeviceCheckShell title={fill(t('checkIn.joinTitle'), { name })} closeLabel={t('checkIn.cancel')} onClose={props.onCancel} closeDisabled={busy} narrow>
			{body}
		</DeviceCheckShell>
	);
}
