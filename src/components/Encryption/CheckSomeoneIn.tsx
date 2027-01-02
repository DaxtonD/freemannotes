import React from 'react';
import { APP_LOCK_OFF, onAppLockChanged, readCachedAppLock } from '../../core/appLock';
import { toHex } from '../../core/crypto/bytes';
import type { ForcedChoiceAnswer } from '../../core/crypto/sas';
import { deviceKeyStore } from '../../core/e2ee/keyStore';
import { letCheckedPersonIn, NotCheckedError } from '../../core/e2ee/letPersonIn';
import { type AwaitingPerson, type CheckFacts, defaultPeopleApi, nudgePerson } from '../../core/e2ee/personCheckApi';
import { PersonHolderFlow, type PersonHolderState } from '../../core/e2ee/personCheckFlow';
import { deviceKeyIdHere } from '../../core/e2ee/workspaceKeys';
import { useBodyScrollLock } from '../../core/useBodyScrollLock';
import { confirmItsYou } from './AnswerDeviceRequest';
import { DeviceCheckShell, fill, useFlowSnapshot } from './deviceCheckShared';
import { useWakeOnPeopleNews } from './peopleNews';
import { SasPicture, sasPictureNameKey } from './sasPictures';
import styles from './DeviceCheck.module.css';

// Checking someone in to an encrypted workspace, from the phone of whoever lets them in (canvas boards
// 13-14; plan decisions 64 and 66). First who they are, in facts rather than a verdict, all of it on
// screen before the buttons (nothing arrives late and pushes them down). When the account is new to
// you, a yellow box says how to be sure it's them. Start asks for your fingerprint, or your password
// when the lock is off, so someone holding your phone can't check themselves in. Then the same seven
// rounds as for your own devices: they read, you tap.
//
// Someone you checked before, with the keys they have now, is let in with no pictures (decision 66 B7).
// If their app isn't open on the workspace, they're asked to open it, and this carries on by itself
// when their check appears.

const ENDINGS: Record<string, string> = {
	mismatch: 'checkIn.endedMismatch',
	'ended-elsewhere': 'checkIn.endedElsewhereHolder',
	gone: 'checkIn.endedGoneHolder',
	'access-changed': 'checkIn.endedAccess',
	taken: 'checkIn.endedTaken',
	cancelled: 'checkIn.endedCancelled',
};

// One tap must not answer two rounds: the next round's options appear under the same finger. A human
// duration, as in AnswerDeviceRequest.
const ROUND_SETTLE_MS = 400;

type Props = {
	t: (key: string) => string;
	userId: string;
	person: AwaitingPerson;
	facts: CheckFacts;
	online: boolean;
	onClose: () => void;
	/** Read the waiting list again (the person's check may have appeared). */
	onRefresh: () => void;
};

function made(t: (key: string) => string, facts: CheckFacts): string {
	const date = facts.accountMadeAt ? new Date(facts.accountMadeAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '';
	const key = facts.createdVia === 'sign-up'
		? 'checkIn.madeSignUp'
		: facts.createdVia === 'invitation'
			? 'checkIn.madeInvitation'
			: facts.createdVia === 'admin'
				? 'checkIn.madeAdmin'
				: facts.createdVia === 'first-account'
					? 'checkIn.madeFirst'
					: 'checkIn.madeUnknown';
	return date ? fill(t(key), { date }) : '';
}

function shared(t: (key: string) => string, facts: CheckFacts): string {
	if (facts.shared === 'since' && facts.sharedSince) {
		return fill(t('checkIn.sharedSince'), { month: new Date(facts.sharedSince).toLocaleDateString(undefined, { year: 'numeric', month: 'long' }) });
	}
	return t(facts.shared === 'undated' ? 'checkIn.sharedUndated' : 'checkIn.sharedNever');
}

export function CheckSomeoneIn(props: Props): React.JSX.Element {
	const { t, person, facts } = props;
	useBodyScrollLock(true, { disableTouchAction: false });
	const who = facts.name?.trim() || person.name?.trim() || facts.email;
	const workspaceName = person.workspaceName || t('workspace.unnamed');
	const [phase, setPhase] = React.useState<'facts' | 'asked' | 'flow' | 'letting-in' | 'in' | 'problem'>('facts');
	const [problem, setProblem] = React.useState<string | null>(null);
	const [flow, setFlow] = React.useState<PersonHolderFlow | null>(null);
	const snapshot = useFlowSnapshot<PersonHolderState>(flow);
	const state = snapshot?.state ?? null;

	const [lock, setLock] = React.useState(() => readCachedAppLock(props.userId) ?? APP_LOCK_OFF);
	React.useEffect(() => onAppLockChanged((changed) => { if (changed === props.userId) setLock(readCachedAppLock(props.userId) ?? APP_LOCK_OFF); }), [props.userId]);
	const passkeys = lock.enabled ? lock.passkeys : [];
	const way: 'fingerprint' | 'password' = passkeys.length > 0 ? 'fingerprint' : 'password';
	const [password, setPassword] = React.useState('');
	const [checking, setChecking] = React.useState(false);
	const [checkMessage, setCheckMessage] = React.useState<string | null>(null);

	const mountedRef = React.useRef(true);
	React.useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
		};
	}, []);
	// Closing mid-check ends it for both sides.
	React.useEffect(() => () => { void flow?.cancel(); }, [flow]);

	const startFlow = React.useCallback(async (sessionId: string) => {
		const keyId = await deviceKeyIdHere(deviceKeyStore(), props.userId);
		if (!mountedRef.current) return;
		if (!keyId) {
			setProblem('checkIn.endedFailed');
			setPhase('problem');
			return;
		}
		const next = new PersonHolderFlow({ userId: props.userId, deviceKeyId: toHex(keyId), workspaceId: person.workspaceId, subjectUserId: person.userId, store: deviceKeyStore() });
		setFlow(next);
		setPhase('flow');
		void next.start(sessionId);
	}, [person.userId, person.workspaceId, props.userId]);

	// Asked them to open the app: their check appearing is the signal to carry on.
	React.useEffect(() => {
		if (phase === 'asked' && person.openCheckId) void startFlow(person.openCheckId);
	}, [person.openCheckId, phase, startFlow]);
	useWakeOnPeopleNews(phase === 'asked' || phase === 'flow', () => {
		if (phase === 'asked') props.onRefresh();
		void flow?.wake();
	});

	const letIn = async () => {
		setPhase('letting-in');
		try {
			await letCheckedPersonIn({ store: deviceKeyStore(), api: defaultPeopleApi, userId: props.userId, workspaceId: person.workspaceId, subjectUserId: person.userId });
			if (mountedRef.current) setPhase('in');
		} catch (error) {
			if (!mountedRef.current) return;
			if (!(error instanceof NotCheckedError)) console.warn('[e2ee] could not let them in', error);
			setProblem(error instanceof NotCheckedError ? 'checkIn.needsPicturesNow' : 'checkIn.lettingInFailed');
			setPhase('problem');
		}
	};

	const begin = () => {
		if (checking) return;
		setCheckMessage(null);
		setChecking(true);
		// Straight from the tap: confirmItsYou asks for the fingerprint before it awaits anything.
		void confirmItsYou({ way, passkeys, password, userId: props.userId }).then(async (answer) => {
			if (!mountedRef.current) return;
			setChecking(false);
			if (!answer.ok) {
				setCheckMessage(answer.messageKey);
				return;
			}
			setPassword('');
			if (facts.checkedBefore) {
				await letIn();
				return;
			}
			if (person.openCheckId) {
				await startFlow(person.openCheckId);
				return;
			}
			setPhase('asked');
			await nudgePerson(person.userId, person.workspaceId).catch(() => undefined);
		});
	};

	const roundShownAt = React.useRef(0);
	const round = state?.stage === 'choosing' ? state.round : -1;
	React.useEffect(() => {
		if (round >= 0) roundShownAt.current = performance.now();
	}, [round]);
	const choose = (choice: ForcedChoiceAnswer) => {
		if (performance.now() - roundShownAt.current < ROUND_SETTLE_MS) return;
		void flow?.answer(choice);
	};

	const line = !props.online ? t('checkIn.offline') : snapshot?.unreachable ? t('checkIn.unreachable') : '';
	const shell = (body: React.ReactNode, footer?: React.ReactNode, closeLabel = t('checkIn.cancel')) => (
		<DeviceCheckShell narrow title={fill(t('checkIn.checkTitle'), { person: who })} closeLabel={closeLabel} onClose={props.onClose} closeDisabled={checking || phase === 'letting-in'} footer={footer}>
			{body}
		</DeviceCheckShell>
	);

	if (phase === 'facts') {
		const newToYou = facts.shared === 'never';
		const usePassword = way === 'password';
		const canStart = props.online && facts.hasIdentity && !checking && (!usePassword || password.length > 0);
		return shell(
			<>
				<p className={styles.stepLabel}>{t('checkIn.whoTitle')}</p>
				<h3 className={styles.title}>{who}</h3>
				<p className={styles.lead}>{facts.email}</p>
				<p className={styles.lead}>{shared(t, facts)}</p>
				<p className={styles.lead}>{made(t, facts)}</p>
				{newToYou && !facts.checkedBefore ? (
					<div className={styles.warningBox} role="note">
						<h4 className={styles.warningTitle}>{t('checkIn.newToYouTitle')}</h4>
						<p className={styles.warningBody}>{fill(t('checkIn.newToYouBody'), { person: who })}</p>
					</div>
				) : null}
				{facts.checkedBefore ? <p className={styles.lead}>{fill(t('checkIn.checkedBeforeBody'), { person: who })}</p> : null}
				{!facts.hasIdentity ? <p className={styles.lead}>{fill(t('checkIn.noIdentityBody'), { person: who })}</p> : null}
				{usePassword ? (
					<div className={styles.lockedGroup}>
						<label htmlFor="check-in-password" className={styles.lead}>{t('appLock.passwordLabel')}</label>
						<input id="check-in-password" className={styles.wordInput} type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} disabled={checking} />
					</div>
				) : null}
				<p className={styles.lockedLine} aria-live="polite">{checkMessage ? t(checkMessage) : line || t(usePassword ? 'checkIn.passwordFirst' : 'checkIn.fingerprintFirst')}</p>
			</>,
			<>
				<button type="button" className={styles.secondaryButton} onClick={props.onClose} disabled={checking}>{t('checkIn.cancel')}</button>
				<button type="button" className={styles.primaryButton} onClick={begin} disabled={!canStart}>
					{checking ? t('newPhrase.checking') : facts.checkedBefore ? fill(t('checkIn.letIn'), { person: who }) : t('checkIn.start')}
				</button>
			</>,
		);
	}

	if (phase === 'asked') {
		return shell(
			<>
				<h3 className={styles.title}>{fill(t('checkIn.askedToOpenTitle'), { person: who, name: workspaceName })}</h3>
				<p className={styles.lead}>{fill(t('checkIn.askedToOpenBody'), { person: who, name: workspaceName })}</p>
				<p className={styles.lockedLine} aria-live="polite">{line}</p>
			</>,
		);
	}

	if (phase === 'letting-in' || state?.stage === 'letting-in') {
		return shell(<><h3 className={styles.title}>{fill(t('checkIn.lettingIn'), { person: who })}</h3><p className={styles.lockedLine} aria-live="polite">{line}</p></>);
	}

	if (phase === 'in' || state?.stage === 'done') {
		return shell(
			<>
				<h3 className={styles.title}>{fill(t('checkIn.inTitle'), { person: who })}</h3>
				<p className={styles.lead}>{fill(t('checkIn.inBody'), { name: workspaceName })}</p>
			</>,
			<button type="button" className={styles.primaryButton} onClick={props.onClose}>{t('checkIn.done')}</button>,
			t('checkIn.done'),
		);
	}

	if (phase === 'problem' || state?.stage === 'ended') {
		const key = phase === 'problem' ? problem ?? 'checkIn.endedFailed' : ENDINGS[(state as { reason: string }).reason] ?? 'checkIn.endedFailed';
		return shell(
			<p className={styles.lead}>{fill(t(key), { person: who })}</p>,
			<button type="button" className={styles.primaryButton} onClick={props.onClose}>{t('checkIn.done')}</button>,
			t('checkIn.done'),
		);
	}

	if (state?.stage === 'choosing') {
		const n = String(state.round + 1);
		return shell(
			<>
				<p className={styles.stepLabel}>{fill(t('checkIn.roundLabel'), { person: who, n, total: String(state.total) })}</p>
				<div className={styles.dots} aria-hidden="true">
					{Array.from({ length: state.total }, (_, index) => (
						<span key={index} className={`${styles.dot} ${index < state.round ? styles.dotDone : ''} ${index === state.round ? styles.dotNow : ''}`} />
					))}
				</div>
				<h3 className={styles.title}>{fill(t('checkIn.roundQuestion'), { person: who, n })}</h3>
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
				<p className={styles.note}>{fill(t('checkIn.roundHint'), { person: who, n })}</p>
				<p className={styles.status} aria-live="polite">{line}</p>
			</>,
		);
	}

	if (state?.stage === 'sending') {
		return shell(<><h3 className={styles.title}>{fill(t('checkIn.allMatchedHolder'), { person: who })}</h3><p className={styles.lockedLine} aria-live="polite">{line}</p></>);
	}

	return shell(<><h3 className={styles.title}>{t('checkIn.gettingPicturesHolder')}</h3><p className={styles.lockedLine} aria-live="polite">{line}</p></>);
}
