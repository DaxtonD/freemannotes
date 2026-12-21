import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCheck } from '@fortawesome/free-solid-svg-icons';
import styles from './NotePickOverlay.module.css';

export type NotePickState = 'off' | 'picked' | 'unpicked';

/**
 * Lies over a card (or a list row) while select mode is on and takes every tap, so ticking a
 * checklist card can't also tick one of its checkboxes, open a link preview, or open the note.
 * One layer on top is far less fragile than teaching each of the card's dozen controls to stand
 * down, and it's gone the moment select mode ends.
 */
export function NotePickOverlay(props: { picked: boolean; label: string; onToggle: () => void; compact?: boolean }): React.JSX.Element {
	return (
		<button
			type="button"
			role="checkbox"
			aria-checked={props.picked}
			aria-label={props.label}
			className={`${styles.overlay}${props.picked ? ` ${styles.picked}` : ''}${props.compact ? ` ${styles.compact}` : ''}`}
			onClick={(event) => {
				event.preventDefault();
				event.stopPropagation();
				props.onToggle();
			}}
		>
			<span className={styles.tick} aria-hidden="true">
				{props.picked ? <FontAwesomeIcon icon={faCheck} /> : null}
			</span>
		</button>
	);
}
