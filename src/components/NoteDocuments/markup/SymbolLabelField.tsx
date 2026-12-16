import React from 'react';
import { MAX_SYMBOL_LABEL } from './markupTypes';
import styles from './SymbolLabelField.module.css';

// A schematic symbol's label (CR1) in the tool bar's options row. It saves when you press Enter or
// leave the field, not on every letter: each save is a markup change, and "CR12" typed a letter at
// a time would be four undo steps and four syncs. Escape puts it back as it was.

export function SymbolLabelField(props: {
	t: (key: string) => string;
	value: string;
	onCommit: (label: string) => void;
	/** What the field says it's for. Left out, "Label" (a symbol's). Rails use it for each rail's label. */
	caption?: string;
	/** Longest it takes. Left out, a symbol label's limit. */
	maxLength?: number;
}): React.JSX.Element {
	const { t, value, onCommit } = props;
	const [draft, setDraft] = React.useState(value);
	// Another symbol selected, Undo, or a collaborator's edit: show the label as it now is.
	React.useEffect(() => {
		setDraft(value);
	}, [value]);
	const commit = (): void => {
		if (draft.trim() !== value) onCommit(draft);
	};
	return (
		<label className={styles.field}>
			<span className={styles.caption}>{props.caption ?? t('documents.symbolLabel')}</span>
			<input
				className={styles.input}
				value={draft}
				maxLength={props.maxLength ?? MAX_SYMBOL_LABEL}
				spellCheck={false}
				autoCapitalize="characters"
				enterKeyHint="done"
				placeholder={t('documents.symbolLabelNone')}
				onChange={(event) => setDraft(event.target.value)}
				onBlur={commit}
				onKeyDown={(event) => {
					// Keys typed here are text, not markup shortcuts (Delete, Space, tool letters).
					event.stopPropagation();
					if (event.key === 'Enter') {
						event.preventDefault();
						commit();
						event.currentTarget.blur();
					} else if (event.key === 'Escape') {
						event.preventDefault();
						setDraft(value);
						event.currentTarget.blur();
					}
				}}
			/>
		</label>
	);
}
