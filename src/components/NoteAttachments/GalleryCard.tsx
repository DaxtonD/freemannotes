import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faMagnifyingGlass, faNoteSticky } from '@fortawesome/free-solid-svg-icons';
import styles from './WorkspaceGallery.module.css';

// One card in the Images or Documents gallery. Both galleries draw exactly this, so a picture and a
// PDF read the same way: the picture, the file's own name, the note it lives in, then one line of
// details ("PDF · 212 KB · 2 pages · Dec 9"). Every card has the same lines in the same places, so
// the rows line up and nothing on a card means different things on different cards.
//
// What's deliberately NOT here: the note's label and collaborator counts and its collection. They
// describe the note, not the file; the gallery already obeys the sidebar's filters for all three,
// and on most cards they only ever said "0 · 0".

type GalleryCardProps = {
	/** The <img> (or placeholder) for the square at the top. */
	thumbnail: React.ReactNode;
	name: string;
	/** Hover text for the name, when the whole name says more (a document's name with its extension). */
	nameTooltip?: string;
	noteTitle: string;
	details: string;
	/** The bit of a document's own text a search matched, so the card shows why it's here. */
	textMatch?: string | null;
	onOpen: () => void;
	/** The "···" button, top right. Sits outside the card's own button so a tap on it doesn't open the file. */
	actions?: React.ReactNode;
};

export function GalleryCard(props: GalleryCardProps): React.JSX.Element {
	return (
		<article className={styles.card}>
			<button type="button" className={styles.cardButton} onClick={props.onOpen}>
				<div className={styles.thumbWrap}>{props.thumbnail}</div>
				<div className={styles.cardText}>
					<p className={styles.cardName} title={props.nameTooltip ?? props.name}>{props.name}</p>
					<p className={styles.cardNote} title={props.noteTitle}>
						<FontAwesomeIcon icon={faNoteSticky} />
						<span>{props.noteTitle}</span>
					</p>
					<p className={styles.cardDetails}>{props.details}</p>
					{props.textMatch ? (
						<p className={styles.textMatch}>
							<FontAwesomeIcon icon={faMagnifyingGlass} />
							<span>{props.textMatch}</span>
						</p>
					) : null}
				</div>
			</button>
			{props.actions ? <div className={styles.cardActions}>{props.actions}</div> : null}
		</article>
	);
}
