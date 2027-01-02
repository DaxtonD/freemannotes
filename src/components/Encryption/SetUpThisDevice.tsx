import React from 'react';
import { useBodyScrollLock } from '../../core/useBodyScrollLock';
import { NoIdentityError, WrongPhraseError, type AdoptResult } from '../../core/e2ee/becomeDevice';
import { thisDeviceName } from '../../core/e2ee/deviceNames';
import { deviceKeyStore } from '../../core/e2ee/keyStore';
import { openWithPhrase } from '../../core/e2ee/openWithPhrase';
import { createBecomeDeviceApi, createRecoveryChangeApi, PairingUnreachableError } from '../../core/e2ee/pairingApi';
import { JoinerFlow, type JoinerState } from '../../core/e2ee/pairingFlow';
import { isPhraseWord, normalizeTypedWord, PHRASE_WORD_COUNT } from '../../core/e2ee/recoveryPhrase';
import { SasPicture, sasPictureNameKey } from './sasPictures';
import { DeviceCheckShell, fill, fillNode, listNames, timeOf, useFlowSnapshot, useWakeOnPairingNews } from './deviceCheckShared';
import { useAppLockShowing } from './recoveryPhraseParts';
import { TurnOnNotifications } from './TurnOnNotifications';
import { getDeviceId } from '../../core/deviceId';
import { markEncryptionAskedAboutPush } from '../../core/pushHere';
import styles from './DeviceCheck.module.css';

/** What setting up brought: `carriedOver`, workspaces made here offline under keys that lost, now under the real ones. */
type SetUpResult = AdoptResult & { carriedOver: string[] };

// Setting up this device to open encrypted workspaces, from another of your devices or with the
// recovery phrase (canvas boards "Starting on a device that can't open it yet" and "How it ends";
// encrypted-workspaces-plan.md decisions 46-51). The other device asks about each picture; this one
// shows all seven and, once the other says they all match, confirms. That tap is load-bearing: it's
// how this device knows the check was with your device and not something the server put in between,
// so the keys are taken only after it.

type Props = {
	t: (key: string) => string;
	userId: string;
	appDeviceId: string;
	startWith: 'device' | 'phrase';
	/** The person's encrypted workspaces, asked for when the keys arrive. */
	workspaceIds: () => readonly string[];
	workspaceNames: Readonly<Record<string, string>>;
	/** The workspace this was opened from, offered once it opens. */
	cameFrom: { id: string; name: string } | null;
	online: boolean;
	onClose: () => void;
	/** The keys are on this device now: rooms waiting for them can connect. */
	onKeysArrived: () => void;
	onOpenWorkspace: (workspaceId: string) => void;
};

const JOINER_ENDINGS: Record<string, string> = {
	mismatch: 'deviceCheck.endMismatchJoiner',
	cancelled: 'deviceCheck.endCancelled',
	'ended-elsewhere': 'deviceCheck.endElsewhereJoiner',
	taken: 'deviceCheck.endElsewhereJoiner',
	'not-me': 'deviceCheck.endNotMeJoiner',
	gone: 'deviceCheck.endGoneJoiner',
	failed: 'deviceCheck.endFailedJoiner',
};

export function SetUpThisDevice(props: Props): React.JSX.Element {
	const { t } = props;
	useBodyScrollLock(true, { disableTouchAction: false });
	const [mode, setMode] = React.useState<'device' | 'phrase'>(props.startWith);
	const [attempt, setAttempt] = React.useState(0);
	const [flow, setFlow] = React.useState<JoinerFlow | null>(null);
	const [finished, setFinished] = React.useState<SetUpResult | null>(null);
	const snapshot = useFlowSnapshot<JoinerState>(flow);
	const propsRef = React.useRef(props);
	propsRef.current = props;

	// One check per attempt; Start again makes a new one. Leaving mid-check, or switching to the
	// phrase, cancels it on the server too.
	React.useEffect(() => {
		if (mode !== 'device' || finished) return;
		const next = new JoinerFlow({
			userId: props.userId,
			appDeviceId: props.appDeviceId,
			label: thisDeviceName(),
			store: deviceKeyStore(),
			becomeApi: createBecomeDeviceApi(),
			workspaceIds: () => propsRef.current.workspaceIds(),
		});
		setFlow(next);
		void next.start();
		return () => {
			const stage = next.getSnapshot().state.stage;
			if (stage !== 'done' && stage !== 'ended') void next.cancel();
			setFlow((current) => (current === next ? null : current));
		};
	}, [mode, attempt, finished, props.userId, props.appDeviceId]);

	const finishedRef = React.useRef(false);
	const finish = React.useCallback((result: SetUpResult) => {
		if (finishedRef.current) return;
		finishedRef.current = true;
		setFinished(result);
		propsRef.current.onKeysArrived();
	}, []);

	const state = snapshot?.state ?? null;
	const unreachable = Boolean(snapshot?.unreachable);
	React.useEffect(() => {
		if (state?.stage === 'done') finish({ opened: state.opened, failed: state.failed, carriedOver: state.carriedOver });
	}, [state, finish]);

	// The other device's moves arrive as a nudge; coming back online or to the tab asks too. A
	// request that never reached the server is sent again.
	useWakeOnPairingNews(flow !== null, () => {
		if (!flow) return;
		if (flow.getSnapshot().state.stage === 'asking') void flow.start();
		else void flow.wake();
	});

	if (finished) {
		const openable = props.cameFrom && finished.opened.includes(props.cameFrom.id) ? props.cameFrom : null;
		// Leaving the done screen any way is the answer to its "turn on notifications" card (plan
		// decision 65): the flows don't ask again on this device.
		const leave = (next: () => void) => () => {
			markEncryptionAskedAboutPush(getDeviceId());
			next();
		};
		return (
			<DeviceCheckShell
				title={t('deviceCheck.setUpTitle')}
				closeLabel={t('common.close')}
				onClose={leave(props.onClose)}
				footer={(
					<button type="button" className={styles.primaryButton} onClick={leave(() => (openable ? props.onOpenWorkspace(openable.id) : props.onClose()))}>
						{openable ? fill(t('deviceCheck.openWorkspace'), { name: openable.name }) : t('common.done')}
					</button>
				)}
			>
				<DoneScreen t={t} result={finished} names={props.workspaceNames} />
			</DeviceCheckShell>
		);
	}

	if (mode === 'phrase') {
		return (
			<PhraseEntry
				t={t}
				online={props.online}
				onClose={props.onClose}
				title={t('deviceCheck.setUpTitle')}
				heading={t('deviceCheck.phraseTitle')}
				lead={t('deviceCheck.phraseLead')}
				note={t('deviceCheck.phraseNoWay')}
				openLabel={t('deviceCheck.phraseOpen')}
				open={async (words) => {
					// A device that already has keys (one that missed a new phrase) takes the new phrase's key
					// and the workspaces made since: what the done screen lists is what really opened.
					const result = await openWithPhrase({
						store: deviceKeyStore(),
						becomeApi: createBecomeDeviceApi(),
						recoveryApi: createRecoveryChangeApi(),
						userId: props.userId,
						appDeviceId: props.appDeviceId,
						words,
						workspaceIds: props.workspaceIds(),
					});
					return () => finish({ opened: result.opened, failed: result.failed, carriedOver: result.carriedOver });
				}}
				problemOf={(error) => {
					if (error instanceof WrongPhraseError) return { line: t('deviceCheck.phraseWrong'), wrong: true };
					if (error instanceof PairingUnreachableError) return { line: t('deviceCheck.phraseNeedsConnection') };
					if (error instanceof NoIdentityError) return { line: t('deviceCheck.noIdentity') };
					console.warn('[e2ee] setting up with the phrase failed', error);
					return { line: t('deviceCheck.phraseFailed') };
				}}
			/>
		);
	}

	const cancel = () => {
		void flow?.cancel();
		props.onClose();
	};

	if (state?.stage === 'ended') {
		return (
			<DeviceCheckShell
				title={t('deviceCheck.setUpTitle')}
				closeLabel={t('common.close')}
				onClose={props.onClose}
				footer={<button type="button" className={styles.primaryButton} onClick={() => setAttempt((n) => n + 1)}>{t('deviceCheck.startAgain')}</button>}
			>
				<h3 className={styles.title}>{t('deviceCheck.endTitle')}</h3>
				<p className={styles.lead}>{t(JOINER_ENDINGS[state.reason] || JOINER_ENDINGS.failed)}</p>
			</DeviceCheckShell>
		);
	}

	if (state?.stage === 'pictures' || state?.stage === 'receiving') {
		const confirmed = state.stage === 'receiving' || state.confirmed;
		const status = unreachable
			? t('deviceCheck.unreachable')
			: state.stage === 'receiving'
				? t('deviceCheck.receiving')
				: confirmed ? t('deviceCheck.confirmedWaiting') : '';
		return (
			<DeviceCheckShell
				title={t('deviceCheck.setUpTitle')}
				closeLabel={t('common.cancel')}
				onClose={cancel}
				footer={(
					<button type="button" className={styles.primaryButton} onClick={() => void flow?.confirm()} disabled={confirmed}>
						{t('deviceCheck.confirmButton')}
					</button>
				)}
			>
				<h3 className={styles.title}>{t('deviceCheck.picturesTitle')}</h3>
				<p className={styles.lead}>{t('deviceCheck.picturesLead')}</p>
				<ol className={styles.pictures} aria-label={t('deviceCheck.picturesTitle')}>
					{state.pictures.map((index, position) => {
						const name = t(sasPictureNameKey(index));
						return (
							<li key={position} className={styles.picture}>
								<span className={styles.pictureNumber}>{position + 1}</span>
								<SasPicture index={index} label={name} size={56} />
								<span className={styles.pictureName}>{name}</span>
							</li>
						);
					})}
				</ol>
				<p className={styles.lead}>{t('deviceCheck.confirmHint')}</p>
				<p className={styles.status} aria-live="polite">{status}</p>
			</DeviceCheckShell>
		);
	}

	// Asking, then waiting for one of the person's other devices to answer.
	const name = thisDeviceName();
	const expiresAt = state?.stage === 'waiting' ? state.expiresAt : '';
	const status = unreachable
		? t('deviceCheck.unreachable')
		: expiresAt ? fill(t('deviceCheck.waitingUntil'), { time: timeOf(expiresAt) }) : t('deviceCheck.asking');
	return (
		<DeviceCheckShell
			title={t('deviceCheck.setUpTitle')}
			closeLabel={t('common.cancel')}
			onClose={cancel}
			footer={(
				<>
					<button type="button" className={`${styles.linkButton} ${styles.footerStart}`} onClick={() => setMode('phrase')}>
						{t('deviceCheck.usePhraseInstead')}
					</button>
					{unreachable && state?.stage === 'asking'
						? <button type="button" className={styles.secondaryButton} onClick={() => void flow?.start()}>{t('app.tryAgain')}</button>
						: null}
				</>
			)}
		>
			<h3 className={styles.title}>{t('deviceCheck.waitingTitle')}</h3>
			<p className={styles.lead}>{t('deviceCheck.waitingLead')}</p>
			<ol className={styles.steps}>
				<li>{t('deviceCheck.stepOpen')}</li>
				<li>{t('deviceCheck.stepBell')}</li>
				<li>{name ? fillNode(t('deviceCheck.stepAnswer'), 'name', <strong>{name}</strong>) : t('deviceCheck.stepAnswerUnnamed')}</li>
			</ol>
			<p className={styles.lead}>{t('deviceCheck.whenAnswers')}</p>
			<p className={styles.status} aria-live="polite">{status}</p>
		</DeviceCheckShell>
	);
}

function DoneScreen(props: { t: (key: string) => string; result: SetUpResult; names: Readonly<Record<string, string>> }): React.JSX.Element {
	const { t } = props;
	const carried = props.result.carriedOver.map((id) => props.names[id] || t('workspace.unnamed'));
	const rows = [
		...props.result.opened.map((id) => ({ id, ready: true })),
		...props.result.failed.map((id) => ({ id, ready: false })),
	];
	return (
		<>
			<h3 className={styles.title}>{t('deviceCheck.doneTitle')}</h3>
			{rows.length > 0 ? (
				<ul className={styles.readyList}>
					{rows.map((row) => (
						<li key={row.id} className={styles.readyRow}>
							<span className={styles.readyName}>{props.names[row.id] || t('workspace.unnamed')}</span>
							{row.ready ? <span className={styles.ready}>{t('deviceCheck.ready')}</span> : <span className={styles.notReady}>{t('deviceCheck.notYet')}</span>}
						</li>
					))}
				</ul>
			) : null}
			{carried.length > 0 ? (
				<p className={styles.lead} role="status">
					{fill(t(carried.length > 1 ? 'encryptionPrefs.carriedOverMany' : 'encryptionPrefs.carriedOver'), { names: listNames(carried) })}
				</p>
			) : null}
			<p className={styles.lead}>{t('deviceCheck.doneLater')}</p>
			<TurnOnNotifications t={t} place="device" />
		</>
	);
}

/** What went wrong, as the line under the words; `wrong` marks every field as the mistake. */
export type PhraseProblem = { line: string; wrong?: boolean };

/**
 * Six words typed in to open something: setting this device up with the phrase, and opening the
 * workspaces Start over locked with the old one (FindOldPhrase.tsx). `open` gets the words normalised
 * and resolves with what to do once the fields are emptied (move to a done screen); whatever it
 * throws, `problemOf` turns into the line under the words.
 */
export function PhraseEntry(props: {
	t: (key: string) => string;
	online: boolean;
	onClose: () => void;
	title: string;
	heading: string;
	lead: string;
	note: string;
	openLabel: string;
	open: (words: string[]) => Promise<() => void>;
	problemOf: (error: unknown) => PhraseProblem;
}): React.JSX.Element {
	const { t } = props;
	const [words, setWords] = React.useState<string[]>(() => Array.from({ length: PHRASE_WORD_COUNT }, () => ''));
	// The words typed so far leave the page while the lock shows, and come back after (decision 61).
	const locked = useAppLockShowing();
	const [touched, setTouched] = React.useState<boolean[]>(() => Array.from({ length: PHRASE_WORD_COUNT }, () => false));
	const [working, setWorking] = React.useState(false);
	const [problem, setProblem] = React.useState<PhraseProblem | null>(null);

	const isWrongWord = (index: number) => touched[index] && words[index].trim() !== '' && !isPhraseWord(words[index]);
	const notAWord = words.findIndex((_, index) => isWrongWord(index));
	const complete = words.every((word) => isPhraseWord(word));

	const setWord = (index: number, value: string) => {
		setProblem(null);
		// Six words pasted into one box (from a password manager) fill the boxes from there on.
		const parts = value.split(/[\s,]+/).filter(Boolean);
		if (parts.length > 1) {
			setWords((current) => {
				const next = [...current];
				parts.slice(0, PHRASE_WORD_COUNT - index).forEach((part, offset) => { next[index + offset] = part; });
				return next;
			});
			setTouched((current) => current.map((was, i) => was || (i >= index && i < index + parts.length)));
			return;
		}
		setWords((current) => current.map((word, i) => (i === index ? value : word)));
	};

	const open = async () => {
		if (!complete || working || !props.online) return;
		setWorking(true);
		setProblem(null);
		try {
			const then = await props.open(words.map(normalizeTypedWord));
			setWords([]);
			then();
		} catch (error) {
			setProblem(props.problemOf(error));
		} finally {
			setWorking(false);
		}
	};

	let line = '';
	if (!props.online) line = t('deviceCheck.phraseNeedsConnection');
	else if (working) line = t('deviceCheck.phraseOpening');
	else if (problem) line = problem.line;
	else if (notAWord >= 0) line = fill(t('deviceCheck.phraseNotAWord'), { n: String(notAWord + 1) });

	return (
		<DeviceCheckShell
			title={props.title}
			closeLabel={t('common.cancel')}
			onClose={props.onClose}
			closeDisabled={working}
			footer={(
				<button type="button" className={styles.primaryButton} onClick={() => void open()} disabled={!complete || working || !props.online}>
					{props.openLabel}
				</button>
			)}
		>
			<h3 className={styles.title}>{props.heading}</h3>
			<p className={styles.lead}>{props.lead}</p>
			<form className={styles.words} onSubmit={(event) => { event.preventDefault(); void open(); }} translate="no">
				{words.map((word, index) => {
					const id = `recovery-word-${index}`;
					const wrong = isWrongWord(index) || Boolean(problem?.wrong);
					return (
						<div key={index} className={styles.wordField}>
							<label className={styles.wordLabel} htmlFor={id}>{fill(t('deviceCheck.wordLabel'), { n: String(index + 1) })}</label>
							<input
								id={id}
								className={`${styles.wordInput} ${wrong ? styles.wordInputWrong : ''}`}
								value={locked ? '' : word}
								readOnly={locked}
								onChange={(event) => setWord(index, event.target.value)}
								onBlur={() => setTouched((current) => current.map((was, i) => (i === index ? true : was)))}
								autoComplete="off"
								autoCapitalize="none"
								autoCorrect="off"
								spellCheck={false}
								enterKeyHint={index === PHRASE_WORD_COUNT - 1 ? 'done' : 'next'}
								aria-invalid={wrong}
								disabled={working}
							/>
						</div>
					);
				})}
				<button type="submit" hidden tabIndex={-1} />
			</form>
			<p className={styles.errorLine} aria-live="polite">{line}</p>
			<p className={styles.note}>{props.note}</p>
		</DeviceCheckShell>
	);
}
