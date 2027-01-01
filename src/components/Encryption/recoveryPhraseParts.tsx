import React from 'react';
import { isAppLockShowing, subscribeAppLockShowing } from '../../core/appLock';
import { generateRecoveryPhrase, isWordAt, normalizeTypedWord, pickWordsToCheck } from '../../core/e2ee/recoveryPhrase';
import styles from './EncryptedWorkspaceSteps.module.css';

/**
 * Whether the fingerprint lock (or its cover) is over the app. Every screen that shows recovery words,
 * or takes them typed, leaves the words out of the page while it is: the lock keeps the rest of the
 * page where it was, and "Save page as" would capture whatever is in it (plan decision 61). What was
 * typed stays in memory and comes back on unlock, so nobody loses their place or their words.
 */
export function useAppLockShowing(): boolean {
	return React.useSyncExternalStore(subscribeAppLockShowing, isAppLockShowing, isAppLockShowing);
}

/** Drawn in a word's place while the lock shows: the same size, nothing in it. */
export const WORD_HIDDEN = '\u2022\u2022\u2022\u2022';

// The two screens every recovery phrase goes through, wherever it's made (the first encrypted
// workspace, and Preferences > Encryption's new phrase): the six words, with Copy and Make a
// different phrase, then two of them typed back. One copy of the words' rules, so the two flows
// can't drift apart on what counts as saved.
//
// Every line that can change (copied, right or wrong word) has its space kept, so nothing below it
// moves when it appears.

export type PhraseToSave = {
	words: string[];
	/** The two positions (0-based) typed back. */
	positions: number[];
	copied: 'no' | 'yes' | 'failed';
	/** Only meaningful once the phrase was copied: then the check screen keeps a line for it. */
	clipboard: 'untouched' | 'clearing' | 'cleared' | 'not-cleared';
	typed: Record<number, string>;
	touched: Record<number, boolean>;
	/** Both words typed back right. */
	allRight: boolean;
	/** Makes the words if there are none yet. */
	ensure: () => void;
	/** Make a different phrase. */
	remake: () => void;
	copy: () => void;
	/** "I've saved it": empties the clipboard if the words were copied. */
	saved: () => void;
	type: (position: number, value: string) => void;
	leave: (position: number) => void;
};

type ClipboardWriter = { writeText(text: string): Promise<void> };

export type PhraseClipboard = {
	/** Puts the words in the clipboard. Rejects if the browser won't. */
	copy(text: string): Promise<void>;
	/** Empties it. Rejects if the browser won't. */
	empty(): Promise<void>;
	/**
	 * Leaving the screen (Cancel, Back, the phone's back button) or making a different phrase: empties
	 * the clipboard if the words are still in it, and leaves it alone otherwise. That may empty
	 * something copied since, which is the lesser loss. Best effort: a browser that refuses (no tap
	 * behind it) keeps it.
	 */
	leave(): void;
	/** Whether the words are still in the clipboard, as far as this page knows. */
	holdsPhrase(): boolean;
};

/**
 * The words' trip through the clipboard. Only a write that worked changes what it knows: a copy
 * that failed never put them there, and an empty that failed didn't take them out.
 */
export function createPhraseClipboard(
	clipboardOf: () => ClipboardWriter | undefined = () => (typeof navigator !== 'undefined' ? navigator.clipboard : undefined),
): PhraseClipboard {
	let holds = false;
	const write = (text: string): Promise<void> => {
		const clipboard = clipboardOf();
		if (!clipboard || typeof clipboard.writeText !== 'function') return Promise.reject(new Error('no clipboard'));
		return clipboard.writeText(text);
	};
	const empty = (): Promise<void> =>
		write('').then(() => {
			holds = false;
		});
	return {
		copy: (text) =>
			write(text).then(() => {
				holds = true;
			}),
		empty,
		leave: () => {
			if (holds) empty().catch(() => undefined);
		},
		holdsPhrase: () => holds,
	};
}

export function useRecoveryPhraseToSave(): PhraseToSave {
	const [words, setWords] = React.useState<string[]>([]);
	const [positions, setPositions] = React.useState<number[]>([]);
	const [copied, setCopied] = React.useState<'no' | 'yes' | 'failed'>('no');
	const [clipboard, setClipboard] = React.useState<PhraseToSave['clipboard']>('untouched');
	const [typed, setTyped] = React.useState<Record<number, string>>({});
	const [touched, setTouched] = React.useState<Record<number, boolean>>({});

	const keeperRef = React.useRef<PhraseClipboard | null>(null);
	if (!keeperRef.current) keeperRef.current = createPhraseClipboard();
	const keeper = keeperRef.current;

	// The words never outlive the screen. (Strings can't be wiped in JavaScript, but they can stop
	// being reachable.) Leaving any way but "I've saved it" empties the clipboard too: see leave().
	React.useEffect(
		() => () => {
			setWords([]);
			keeper.leave();
		},
		[keeper],
	);

	const remake = React.useCallback(() => {
		// The old phrase is about to mean nothing; don't leave it sitting in the clipboard looking
		// like the real one. (A tap, so the page may write the clipboard.)
		keeper.leave();
		setWords(generateRecoveryPhrase());
		setPositions(pickWordsToCheck());
		setCopied('no');
		setTyped({});
		setTouched({});
	}, [keeper]);

	const ensure = React.useCallback(() => {
		if (words.length === 0) remake();
	}, [remake, words.length]);

	const copy = React.useCallback(() => {
		keeper.copy(words.join(' ')).then(
			() => setCopied('yes'),
			() => setCopied('failed'),
		);
	}, [keeper, words]);

	const saved = React.useCallback(() => {
		// A web page can only write the clipboard reliably while it's being tapped, so this tap is
		// the moment to empty it, not a timer (it would fire while you're in the password manager).
		if (copied !== 'yes') return;
		setClipboard('clearing');
		keeper.empty().then(
			() => setClipboard('cleared'),
			() => setClipboard('not-cleared'),
		);
	}, [copied, keeper]);

	const type = React.useCallback((position: number, value: string) => setTyped((current) => ({ ...current, [position]: value })), []);
	const leave = React.useCallback((position: number) => setTouched((current) => ({ ...current, [position]: true })), []);

	const allRight = positions.length > 0 && positions.every((position) => isWordAt(words, position, typed[position] || ''));
	return { words, positions, copied, clipboard, typed, touched, allRight, ensure, remake, copy, saved, type, leave };
}

/** The six words, Copy and Make a different phrase, and the line saying whether it copied. */
export function PhraseWords(props: { t: (key: string) => string; phrase: PhraseToSave; copiedText?: string }): React.JSX.Element {
	const { t, phrase } = props;
	const locked = useAppLockShowing();
	return (
		<>
			{/* translate="no": a browser translating the page would otherwise translate the words,
			    and a translated phrase opens nothing. */}
			<ol className={styles.words} translate="no">
				{phrase.words.map((word, index) => (
					<li key={index} className={styles.word}>
						<span className={styles.wordNumber} aria-hidden="true">
							{index + 1}
						</span>
						<span className={styles.wordText}>{locked ? WORD_HIDDEN : word}</span>
					</li>
				))}
			</ol>
			<div className={styles.phraseActions}>
				<button type="button" className={styles.secondaryButton} onClick={phrase.copy}>
					{t('encrypt.copy')}
				</button>
				<button type="button" className={styles.secondaryButton} onClick={phrase.remake}>
					{t('encrypt.newPhrase')}
				</button>
			</div>
			<p className={styles.statusLine} role="status">
				{phrase.copied === 'yes' ? (props.copiedText ?? t('encrypt.copied')) : phrase.copied === 'failed' ? t('encrypt.copyFailed') : ''}
			</p>
		</>
	);
}

/** Whether the clipboard was emptied. There from the first frame whenever the words were copied, so the answer doesn't push the screen down. */
export function PhraseClipboardLine(props: { t: (key: string) => string; phrase: PhraseToSave }): React.JSX.Element | null {
	const { t, phrase } = props;
	if (phrase.clipboard === 'untouched') return null;
	// While it's being emptied, the answer it will most likely give holds the space, unseen: it runs to
	// three or four lines on a phone, more than the line keeps, and the check fields under it mustn't
	// jump when it arrives.
	if (phrase.clipboard === 'clearing') {
		return (
			<p className={styles.statusLine} aria-hidden="true" style={{ visibility: 'hidden' }}>
				{t('encrypt.clipboardCleared')}
			</p>
		);
	}
	return (
		<p className={styles.statusLine} role="status">
			{phrase.clipboard === 'cleared' ? t('encrypt.clipboardCleared') : t('encrypt.clipboardNotCleared')}
		</p>
	);
}

function fill(text: string, values: Record<string, string>): string {
	return Object.entries(values).reduce((out, [key, value]) => out.split(`{${key}}`).join(value), text);
}

/** The two words typed back. Wrong is said only once they've left the field: no scolding mid-word. */
export function PhraseCheckFields(props: { t: (key: string) => string; phrase: PhraseToSave; disabled: boolean; idPrefix: string }): React.JSX.Element {
	const { t, phrase } = props;
	const locked = useAppLockShowing();
	return (
		<>
			{phrase.positions.map((position) => {
				const value = phrase.typed[position] || '';
				const right = isWordAt(phrase.words, position, value);
				const wrong = !right && Boolean(phrase.touched[position]) && normalizeTypedWord(value).length > 0;
				const id = `${props.idPrefix}-${position}`;
				return (
					<div key={position} className={styles.checkField}>
						<label htmlFor={id} className={styles.fieldLabel}>
							{fill(t('encrypt.wordLabel'), { n: String(position + 1) })}
						</label>
						<input
							id={id}
							className={`${styles.wordInput} ${right ? styles.wordInputRight : ''} ${wrong ? styles.wordInputWrong : ''}`}
							value={locked ? '' : value}
							readOnly={locked}
							onChange={(event) => phrase.type(position, event.target.value)}
							onBlur={() => phrase.leave(position)}
							autoComplete="off"
							autoCapitalize="none"
							autoCorrect="off"
							spellCheck={false}
							translate="no"
							disabled={props.disabled}
							aria-invalid={wrong}
						/>
						<p className={`${styles.wordFeedback} ${right ? styles.feedbackRight : wrong ? styles.feedbackWrong : ''}`} role="status">
							{right ? t('encrypt.wordRight') : wrong ? t('encrypt.wordWrong') : ''}
						</p>
					</div>
				);
			})}
		</>
	);
}
