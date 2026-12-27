import React from 'react';
import { useBackButtonTarget } from '../../core/backButtonLayer';
import { generateRecoveryPhrase, isWordAt, normalizeTypedWord, pickWordsToCheck } from '../../core/e2ee/recoveryPhrase';
import styles from './EncryptedWorkspaceSteps.module.css';

// The screens after "Encrypt it" is switched on in New workspace (canvas screens 2, 2b, 2c, 3, 4;
// decided 2026-12-26). Someone making their first encrypted workspace sees what changes, then their
// recovery phrase, then types two of its words back. Someone whose phrase already covers it sees one
// short screen and makes it in one tap. The Workspaces window owns the name, the request and the
// list; this owns the words.
//
// Every line that can change (copied, right or wrong word) has its space kept, so nothing below it
// moves when it appears.

export type FirstTimeState =
	/** The server has no identity for this person: go ahead. */
	| 'ready'
	/** Offline, so the server can't be asked (decision 41): Continue stays, greyed, with a line why. */
	| 'offline'
	/** The server holds an identity made on another device. */
	| 'elsewhere'
	/** Online, but the server didn't answer. */
	| 'check-failed';

type Step = 'what' | 'covered' | 'details' | 'phrase' | 'check';

type Props = {
	t: (key: string) => string;
	/** The new workspace's name, as typed. */
	name: string;
	/** True when this device already holds the person's keys: screen 2b. */
	hasKeysHere: boolean;
	/** One of their encrypted workspaces, to name on screen 2b. */
	coveredBy: string | null;
	firstTime: FirstTimeState;
	/** "Making keys…" (the phrase step, a second or two) then "Making {name}…". */
	making: null | 'keys' | 'workspace';
	onCancel: () => void;
	onRetryCheck: () => void;
	onMake: (phraseWords: string[] | null) => void;
};

function fill(text: string, values: Record<string, string>): string {
	return Object.entries(values).reduce((out, [key, value]) => out.split(`{${key}}`).join(value), text);
}

export function EncryptedWorkspaceSteps(props: Props): React.JSX.Element {
	const { t } = props;
	const [step, setStep] = React.useState<Step>(props.hasKeysHere ? 'covered' : 'what');
	// Where Back from "Everything that changes" goes.
	const [detailsFrom, setDetailsFrom] = React.useState<Step>('what');
	const [words, setWords] = React.useState<string[]>([]);
	const [positions, setPositions] = React.useState<number[]>([]);
	const [copied, setCopied] = React.useState<'no' | 'yes' | 'failed'>('no');
	// Only meaningful once the phrase was copied: then the check screen keeps a line for it.
	const [clipboard, setClipboard] = React.useState<'untouched' | 'clearing' | 'cleared' | 'not-cleared'>('untouched');
	const [typed, setTyped] = React.useState<Record<number, string>>({});
	const [touched, setTouched] = React.useState<Record<number, boolean>>({});

	// The words never outlive this screen. (Strings can't be wiped in JavaScript, but they can stop
	// being reachable.)
	React.useEffect(() => () => setWords([]), []);

	const name = props.name.trim();
	const busy = props.making !== null;

	// The phone's Back button does what this screen's own Back or Cancel does, one screen at a time,
	// and waits while the workspace is being made (core/backButtonLayer.ts).
	const backAction = step === 'details'
		? () => setStep(detailsFrom)
		: step === 'phrase'
			? () => setStep('what')
			: step === 'check'
				? () => setStep('phrase')
				: props.onCancel;
	useBackButtonTarget(backAction, busy);

	const newPhrase = React.useCallback(() => {
		// The old phrase is about to mean nothing; don't leave it sitting in the clipboard looking
		// like the real one. (A tap, so the page may write the clipboard.)
		if (copied === 'yes') navigator.clipboard?.writeText?.('').catch(() => undefined);
		setWords(generateRecoveryPhrase());
		setPositions(pickWordsToCheck());
		setCopied('no');
		setTyped({});
		setTouched({});
	}, [copied]);

	const openPhrase = React.useCallback(() => {
		if (words.length === 0) newPhrase();
		setStep('phrase');
	}, [newPhrase, words.length]);

	const copyPhrase = React.useCallback(() => {
		const text = words.join(' ');
		if (!navigator.clipboard?.writeText) {
			setCopied('failed');
			return;
		}
		navigator.clipboard.writeText(text).then(
			() => setCopied('yes'),
			() => setCopied('failed'),
		);
	}, [words]);

	const savedIt = React.useCallback(() => {
		// A web page can only write the clipboard reliably while it's being tapped, so this tap is
		// the moment to empty it, not a timer (it would fire while you're in the password manager).
		if (copied === 'yes') {
			if (navigator.clipboard?.writeText) {
				setClipboard('clearing');
				navigator.clipboard.writeText('').then(
					() => setClipboard('cleared'),
					() => setClipboard('not-cleared'),
				);
			} else {
				setClipboard('not-cleared');
			}
		}
		setStep('check');
	}, [copied]);

	const allRight = positions.length > 0 && positions.every((position) => isWordAt(words, position, typed[position] || ''));

	const stepLabel = (n: number) => <p className={styles.stepLabel}>{fill(t('encrypt.stepOf'), { step: String(n), total: '3' })}</p>;
	const detailsLink = (from: Step) => (
		<button
			type="button"
			className={styles.linkButton}
			onClick={() => {
				setDetailsFrom(from);
				setStep('details');
			}}
		>
			{t('encrypt.everythingLink')}
		</button>
	);
	const point = (title: string, body: string) => (
		<div className={styles.point}>
			<h4 className={styles.pointTitle}>{title}</h4>
			<p className={styles.pointBody}>{body}</p>
		</div>
	);

	if (step === 'details') {
		const serverSees = [1, 2, 3, 4, 5, 6].map((n) => t(`encrypt.detailsServer${n}`));
		const different = [1, 2, 3, 4].map((n) => t(`encrypt.detailsDifferent${n}`));
		return (
			<div className={styles.screen}>
				<h3 className={styles.title}>{t('encrypt.detailsTitle')}</h3>
				{point(t('encrypt.detailsWhoTitle'), t('encrypt.detailsWhoBody'))}
				<div className={styles.point}>
					<h4 className={styles.pointTitle}>{t('encrypt.detailsServerTitle')}</h4>
					<ul className={styles.bullets}>
						{serverSees.map((line) => (
							<li key={line}>{line}</li>
						))}
					</ul>
				</div>
				<div className={styles.point}>
					<h4 className={styles.pointTitle}>{t('encrypt.detailsDifferentTitle')}</h4>
					<ul className={styles.bullets}>
						{different.map((line) => (
							<li key={line}>{line}</li>
						))}
					</ul>
				</div>
				{point(t('encrypt.detailsNotYetTitle'), t('encrypt.detailsNotYetBody'))}
				{point(t('encrypt.detailsMoveInTitle'), t('encrypt.detailsMoveInBody'))}
				{point(t('encrypt.forGoodTitle'), t('encrypt.detailsForGoodBody'))}
				{point(t('encrypt.detailsLoseTitle'), t('encrypt.detailsLoseBody'))}
				<div className={styles.buttons}>
					<button type="button" className={styles.secondaryButton} onClick={() => setStep(detailsFrom)}>
						{t('encrypt.back')}
					</button>
				</div>
			</div>
		);
	}

	if (step === 'covered') {
		const other = props.coveredBy;
		return (
			<div className={styles.screen}>
				<h3 className={styles.title}>{fill(t('encrypt.whatTitle'), { name })}</h3>
				{point(
					t('encrypt.coveredTitle'),
					other ? fill(t('encrypt.coveredBody'), { name, other }) : fill(t('encrypt.coveredBodyNoName'), { name }),
				)}
				{point(other ? fill(t('encrypt.worksLikeTitle'), { other }) : t('encrypt.worksLikeTitleNoName'), t('encrypt.worksLikeBody'))}
				{point(t('encrypt.forGoodTitle'), fill(t('encrypt.forGoodBody'), { name }))}
				{detailsLink('covered')}
				<div className={styles.buttons}>
					<button type="button" className={styles.secondaryButton} onClick={props.onCancel} disabled={busy}>
						{t('common.cancel')}
					</button>
					<button type="button" className={styles.primaryButton} onClick={() => props.onMake(null)} disabled={busy}>
						{busy ? fill(t('encrypt.making'), { name }) : fill(t('encrypt.make'), { name })}
					</button>
				</div>
			</div>
		);
	}

	if (step === 'what') {
		if (props.firstTime === 'elsewhere') {
			return (
				<div className={styles.screen}>
					<h3 className={styles.title}>{t('encrypt.setUpElsewhereTitle')}</h3>
					<p className={styles.pointBody}>{t('encrypt.setUpElsewhereBody')}</p>
					<div className={styles.buttons}>
						<button type="button" className={styles.secondaryButton} onClick={props.onCancel}>
							{t('encrypt.back')}
						</button>
					</div>
				</div>
			);
		}
		const canContinue = props.firstTime === 'ready';
		return (
			<div className={styles.screen}>
				{stepLabel(1)}
				<h3 className={styles.title}>{fill(t('encrypt.whatTitle'), { name })}</h3>
				{point(fill(t('encrypt.whoTitle'), { name }), t('encrypt.whoBody'))}
				{point(t('encrypt.phraseNextTitle'), t('encrypt.phraseNextBody'))}
				{point(t('encrypt.differentTitle'), t('encrypt.differentBody'))}
				{point(t('encrypt.forGoodTitle'), fill(t('encrypt.forGoodBody'), { name }))}
				{detailsLink('what')}
				{/* Kept in place whatever the state, so Continue never moves. */}
				<p className={styles.statusLine} role="status">
					{props.firstTime === 'offline' ? t('encrypt.firstNeedsConnection') : props.firstTime === 'check-failed' ? t('encrypt.checkFailed') : ''}
				</p>
				<div className={styles.buttons}>
					<button type="button" className={styles.secondaryButton} onClick={props.onCancel}>
						{t('common.cancel')}
					</button>
					{props.firstTime === 'check-failed' ? (
						<button type="button" className={styles.primaryButton} onClick={props.onRetryCheck}>
							{t('encrypt.tryAgain')}
						</button>
					) : (
						<button type="button" className={styles.primaryButton} onClick={openPhrase} disabled={!canContinue}>
							{t('encrypt.continue')}
						</button>
					)}
				</div>
			</div>
		);
	}

	if (step === 'phrase') {
		return (
			<div className={styles.screen}>
				{stepLabel(2)}
				<h3 className={styles.title}>{t('encrypt.phraseTitle')}</h3>
				<p className={styles.pointBody}>{t('encrypt.phraseBody')}</p>
				{/* translate="no": a browser translating the page would otherwise translate the words,
				    and a translated phrase opens nothing. */}
				<ol className={styles.words} translate="no">
					{words.map((word, index) => (
						<li key={index} className={styles.word}>
							<span className={styles.wordNumber} aria-hidden="true">
								{index + 1}
							</span>
							<span className={styles.wordText}>{word}</span>
						</li>
					))}
				</ol>
				<div className={styles.phraseActions}>
					<button type="button" className={styles.secondaryButton} onClick={copyPhrase}>
						{t('encrypt.copy')}
					</button>
					<button type="button" className={styles.secondaryButton} onClick={newPhrase}>
						{t('encrypt.newPhrase')}
					</button>
				</div>
				<p className={styles.statusLine} role="status">
					{copied === 'yes' ? t('encrypt.copied') : copied === 'failed' ? t('encrypt.copyFailed') : ''}
				</p>
				{point(t('encrypt.keepTitle'), t('encrypt.keepBody'))}
				<p className={styles.note}>{t('encrypt.lastLook')}</p>
				<div className={styles.buttons}>
					<button type="button" className={styles.secondaryButton} onClick={() => setStep('what')}>
						{t('encrypt.back')}
					</button>
					<button type="button" className={styles.primaryButton} onClick={savedIt}>
						{t('encrypt.saved')}
					</button>
				</div>
			</div>
		);
	}

	// step === 'check'
	return (
		<div className={styles.screen}>
			{stepLabel(3)}
			<h3 className={styles.title}>{t('encrypt.checkTitle')}</h3>
			{/* Its line is there from the first frame whenever the phrase was copied, so the answer
			    arriving a moment later doesn't push the screen down. */}
			{clipboard !== 'untouched' ? (
				<p className={styles.statusLine} role="status">
					{clipboard === 'cleared' ? t('encrypt.clipboardCleared') : clipboard === 'not-cleared' ? t('encrypt.clipboardNotCleared') : ''}
				</p>
			) : null}
			<p className={styles.pointBody}>{t('encrypt.checkBody')}</p>
			<form
				className={styles.checkForm}
				onSubmit={(event) => {
					event.preventDefault();
					if (allRight && !busy) props.onMake(words);
				}}
			>
				{positions.map((position) => {
					const value = typed[position] || '';
					const right = isWordAt(words, position, value);
					// Wrong is said only once they've left the field: no scolding mid-word.
					const wrong = !right && Boolean(touched[position]) && normalizeTypedWord(value).length > 0;
					const id = `encrypt-check-word-${position}`;
					return (
						<div key={position} className={styles.checkField}>
							<label htmlFor={id} className={styles.fieldLabel}>
								{fill(t('encrypt.wordLabel'), { n: String(position + 1) })}
							</label>
							<input
								id={id}
								className={`${styles.wordInput} ${right ? styles.wordInputRight : ''} ${wrong ? styles.wordInputWrong : ''}`}
								value={value}
								onChange={(event) => setTyped((current) => ({ ...current, [position]: event.target.value }))}
								onBlur={() => setTouched((current) => ({ ...current, [position]: true }))}
								autoComplete="off"
								autoCapitalize="none"
								autoCorrect="off"
								spellCheck={false}
								translate="no"
								disabled={busy}
								aria-invalid={wrong}
							/>
							<p className={`${styles.wordFeedback} ${right ? styles.feedbackRight : wrong ? styles.feedbackWrong : ''}`} role="status">
								{right ? t('encrypt.wordRight') : wrong ? t('encrypt.wordWrong') : ''}
							</p>
						</div>
					);
				})}
				<p className={styles.note}>
					{t('encrypt.cantFind')}{' '}
					<button type="button" className={styles.inlineLink} onClick={() => setStep('phrase')} disabled={busy}>
						{t('encrypt.backToWords')}
					</button>{' '}
					{t('encrypt.sameSix')}
				</p>
				{point(t('encrypt.nextTitle'), fill(t('encrypt.nextBody'), { name }))}
				<div className={styles.buttons}>
					<button type="button" className={styles.secondaryButton} onClick={() => setStep('phrase')} disabled={busy}>
						{t('encrypt.back')}
					</button>
					<button type="submit" className={styles.primaryButton} disabled={!allRight || busy}>
						{props.making === 'keys' ? t('encrypt.makingKeys') : props.making === 'workspace' ? fill(t('encrypt.making'), { name }) : fill(t('encrypt.make'), { name })}
					</button>
				</div>
			</form>
		</div>
	);
}
