import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowRight, faCircleCheck, faCrosshairs, faRotateLeft } from '@fortawesome/free-solid-svg-icons';
import styles from './OverlayAlign.module.css';

// The walk-through card over the page while an overlay is lined up (useOverlayAlign.ts). It says
// what the next tap is for, shows the four picks as A and B on the overlay then A and B on the
// sheet (the same marks the page draws), and stays put until the job's done or cancelled. Once it
// snaps into place it turns into a "Lined up" card instead of just vanishing: start over, go back
// to the setup panel to fine-tune, or add it to the layers right there. That last one matters on a
// phone, where the setup panel is closed by then: a card that only said "Done" left the overlay a
// draft nobody else would ever see unless you knew to reopen Layers and press Add.
//
// It sits at the bottom, where a thumb reaches Undo and Cancel, and tells the page area how tall it
// is (--pdf-guide-room on its parent): the viewer adds that much room under the last page, so
// nothing on any sheet is stuck behind the card.

type Translate = (key: string) => string;

const STEP_KEYS = ['documents.overlayAlignStep1', 'documents.overlayAlignStep2', 'documents.overlayAlignStep3', 'documents.overlayAlignStep4'] as const;
/** The card's gap to the bottom edge (.guide in OverlayAlign.module.css), counted into the room it asks for. */
const GUIDE_MARGIN_PX = 10;

type OverlayAlignGuideProps = {
	t: Translate;
	/** The overlay as the Layers panel names it, "Page 3: M-101 Mechanical" and so on. */
	overlayName: string;
	/** Its tint, or the stand-in colour for an untinted one: the chips match the marks on the page. */
	color: string;
	isCoarsePointer: boolean;
	/** Picks so far (0-3) and whether the last tap was refused as too close; null once it's lined up. */
	picking: { picked: number; tooClose: boolean } | null;
	onUndo: () => void;
	onCancel: () => void;
	onStartOver: () => void;
	/** Back to the setup panel to adjust by hand (reopening it on a phone). */
	onFineTune: () => void;
	/** "Add to layers" for a new overlay, "Save" for one being adjusted. */
	commitLabel: string;
	onCommit: () => void;
};

export function OverlayAlignGuide(props: OverlayAlignGuideProps): React.JSX.Element {
	const { t, picking } = props;
	const style = { '--align-color': props.color } as React.CSSProperties;
	const cardRef = React.useRef<HTMLElement | null>(null);

	React.useLayoutEffect(() => {
		const card = cardRef.current;
		const host = card?.parentElement;
		if (!card || !host) return undefined;
		const update = (): void => host.style.setProperty('--pdf-guide-room', `${Math.ceil(card.offsetHeight + GUIDE_MARGIN_PX * 2)}px`);
		update();
		const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
		observer?.observe(card);
		return () => {
			observer?.disconnect();
			host.style.removeProperty('--pdf-guide-room');
		};
	}, []);

	if (!picking) {
		return (
			<section ref={cardRef} className={styles.guide} style={style} aria-label={t('documents.overlayAlignDone')} data-overlay-align-guide="done">
				<div className={styles.head}>
					<FontAwesomeIcon icon={faCircleCheck} className={styles.headIcon} />
					<strong className={styles.title} role="status">{t('documents.overlayAlignDone')}</strong>
					<span className={styles.name}>{props.overlayName}</span>
				</div>
				<p className={styles.text}>{t('documents.overlayAlignDoneHint')}</p>
				<div className={styles.actions}>
					<button type="button" className={styles.button} onClick={props.onStartOver}>
						<FontAwesomeIcon icon={faRotateLeft} /> {t('documents.overlayAlignStartOver')}
					</button>
					<span className={styles.spacer} />
					<button type="button" className={styles.button} onClick={props.onFineTune}>
						{t('documents.overlayAlignFineTune')}
					</button>
					<button type="button" className={`${styles.button} ${styles.buttonPrimary}`} onClick={props.onCommit}>
						{props.commitLabel}
					</button>
				</div>
			</section>
		);
	}

	const step = Math.min(3, picking.picked);
	const chip = (index: number, label: string, on: 'overlay' | 'sheet'): React.JSX.Element => {
		const state = index < picking.picked ? 'done' : index === picking.picked ? 'current' : 'todo';
		return <span key={index} className={styles.chip} data-on={on} data-state={state}>{label}</span>;
	};

	return (
		<section
			ref={cardRef}
			className={styles.guide}
			style={style}
			aria-label={`${t('documents.overlayAlignTitle')}: ${props.overlayName}`}
			data-overlay-align-guide="picking"
		>
			<div className={styles.head}>
				<FontAwesomeIcon icon={faCrosshairs} className={styles.headIcon} />
				<strong className={styles.title}>{t('documents.overlayAlignTitle')}</strong>
				<span className={styles.name}>{props.overlayName}</span>
			</div>
			{/* A B → A B, labelled, so the four taps read as two pairs. */}
			<div className={styles.progress} aria-hidden="true">
				<span className={styles.groupLabel}>{t('documents.overlayAlignOnOverlay')}</span>
				{chip(0, 'A', 'overlay')}
				{chip(1, 'B', 'overlay')}
				<FontAwesomeIcon icon={faArrowRight} className={styles.progressArrow} />
				<span className={styles.groupLabel}>{t('documents.overlayAlignOnSheet')}</span>
				{chip(2, 'A', 'sheet')}
				{chip(3, 'B', 'sheet')}
			</div>
			<p className={`${styles.text}${picking.tooClose ? ` ${styles.textWarn}` : ''}`} role="status">
				{t(picking.tooClose ? 'documents.overlayAlignTooClose' : STEP_KEYS[step])}
			</p>
			<p className={styles.tip}>{t(props.isCoarsePointer ? 'documents.overlayAlignTipTouch' : 'documents.overlayAlignTipMouse')}</p>
			<div className={styles.actions}>
				<button type="button" className={styles.button} onClick={props.onUndo} disabled={picking.picked === 0}>
					<FontAwesomeIcon icon={faRotateLeft} /> {t('documents.overlayAlignUndo')}
				</button>
				<span className={styles.spacer} />
				<button type="button" className={styles.button} onClick={props.onCancel}>
					{t('documents.overlayAlignCancel')}
				</button>
			</div>
		</section>
	);
}
