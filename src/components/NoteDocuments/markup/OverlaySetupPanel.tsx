import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
	faArrowDown,
	faArrowLeft,
	faArrowRight,
	faArrowRotateLeft,
	faArrowRotateRight,
	faArrowUp,
	faCrosshairs,
	faMinus,
	faPlus,
} from '@fortawesome/free-solid-svg-icons';
import { nudge, rotate, stretch, type SheetOverlay } from './markupOverlays';
import { overlaySourceLabel, TintSwatches, NO_TINT_SWATCH, type OverlaySource } from './SheetOverlayRows';
import type { OverlaySetup } from './useOverlaySetup';
import styles from './OverlaySetup.module.css';

// Setting one overlay up: what fills the Layers tab from picking a page until "Add to layers" (or,
// for one already added, from "Line up and adjust" until "Save"). The draft it works on is this
// device's alone until then (useOverlaySetup.ts).
//
// It used to be a few rows squeezed under the overlay's name in the list, small arrows beside
// labels they didn't line up with, and a phone had to scroll to find half of it. With the tab to
// itself: one big Line up button, a proper arrow pad, labelled rows for Turn and Stretch, and a
// Fine/Coarse switch, because the only way to a bigger step was Shift-click and a phone has no
// Shift. Nudging an overlay an inch on a phone was 72 taps.

type Translate = (key: string) => string;

/** Fine steps, in page units (1/72"), percent and degrees. Coarse (or Shift) is ten times each. */
const NUDGE_UNITS = 1;
const STRETCH_PERCENT = 0.25;
const TURN_DEGREES = 0.1;
const COARSE = 10;

type OverlaySetupPanelProps = {
	t: Translate;
	setup: OverlaySetup;
	/** The size of the sheet it lies over, in page units: turning and stretching happen about its centre. */
	sheetSize: { width: number; height: number } | null;
	sources: ReadonlyArray<OverlaySource>;
	/** Pages a new overlay can show instead (not the sheet itself). */
	choices: ReadonlyArray<OverlaySource>;
	opacity: number;
	onSetOpacity: (opacity: number) => void;
	/** Being lined up right now (the steps are on the page). */
	aligning: boolean;
	onAlign: () => void;
	onCancelAlign: () => void;
	onChange: (overlay: SheetOverlay) => void;
	onPickSource: (sourcePage: number) => void;
	onCoarse: (coarse: boolean) => void;
	onCommit: () => void;
	onCancel: () => void;
};

export function OverlaySetupPanel(props: OverlaySetupPanelProps): React.JSX.Element {
	const { t, setup } = props;
	const { overlay } = setup;
	const name = overlaySourceLabel(t, props.sources, overlay.sourcePage);
	const centre = props.sheetSize ? { x: props.sheetSize.width / 2, y: props.sheetSize.height / 2 } : { x: 0, y: 0 };
	const percent = Math.round(props.opacity * 100);
	const step = (event: React.MouseEvent): number => (setup.coarse || event.shiftKey ? COARSE : 1);
	const change = (matrix: SheetOverlay['matrix']): void => props.onChange({ ...overlay, matrix });

	const move = (dx: number, dy: number, label: string, icon: typeof faArrowUp, area: string): React.JSX.Element => (
		<button
			type="button"
			className={styles.padButton}
			style={{ gridArea: area }}
			aria-label={label}
			title={label}
			onClick={(event) => change(nudge(overlay.matrix, dx * NUDGE_UNITS * step(event), dy * NUDGE_UNITS * step(event)))}
		>
			<FontAwesomeIcon icon={icon} />
		</button>
	);
	const adjustRow = (label: string, less: { label: string; icon: typeof faMinus; run: (event: React.MouseEvent) => void }, more: { label: string; icon: typeof faPlus; run: (event: React.MouseEvent) => void }): React.JSX.Element => (
		<div className={styles.adjustRow}>
			<span className={styles.adjustLabel}>{label}</span>
			<button type="button" className={styles.stepButton} aria-label={less.label} title={less.label} onClick={less.run}>
				<FontAwesomeIcon icon={less.icon} />
			</button>
			<button type="button" className={styles.stepButton} aria-label={more.label} title={more.label} onClick={more.run}>
				<FontAwesomeIcon icon={more.icon} />
			</button>
		</div>
	);
	const stretchBy = (event: React.MouseEvent, sign: number, axis: 'across' | 'down'): void => {
		const amount = (1 + (sign * STRETCH_PERCENT) / 100) ** step(event);
		change(stretch(overlay.matrix, axis === 'across' ? amount : 1, axis === 'down' ? amount : 1, centre));
	};

	return (
		<section className={styles.panel} aria-label={t(setup.isNew ? 'documents.overlaySetupNew' : 'documents.overlaySetupEdit')} data-overlay-setup={setup.isNew ? 'new' : 'edit'}>
			<div className={styles.scroll}>
				<div className={styles.head}>
					<span className={styles.dot} style={{ background: overlay.tint ?? NO_TINT_SWATCH }} aria-hidden="true" />
					<div className={styles.titles}>
						<strong className={styles.title}>{t(setup.isNew ? 'documents.overlaySetupNew' : 'documents.overlaySetupEdit')}</strong>
						<span className={styles.name}>{name}</span>
					</div>
				</div>
				{setup.isNew ? (
					// Picked the wrong page? Swap it here; it's still a draft, so nothing else changes.
					<select
						className={styles.pagePick}
						value={overlay.sourcePage}
						aria-label={t('documents.overlayPagePick')}
						onChange={(event) => props.onPickSource(Number(event.target.value))}
					>
						{props.choices.map((candidate) => (
							<option key={candidate.pdfPage} value={candidate.pdfPage}>{overlaySourceLabel(t, props.sources, candidate.pdfPage)}</option>
						))}
					</select>
				) : null}

				{props.aligning ? (
					<div className={styles.aligning} role="status">
						<span>{t('documents.overlayAlignInPanel')}</span>
						<button type="button" className={styles.secondary} onClick={props.onCancelAlign}>{t('documents.overlayAlignCancel')}</button>
					</div>
				) : (
					<button type="button" className={styles.alignButton} onClick={props.onAlign}>
						<FontAwesomeIcon icon={faCrosshairs} />
						<span>{t('documents.overlayAlign')}</span>
					</button>
				)}

				<div className={styles.sectionHead}>
					<span>{t('documents.overlayAdjust')}</span>
					<div className={styles.segmented} role="radiogroup" aria-label={t('documents.overlayStep')}>
						<button type="button" role="radio" aria-checked={!setup.coarse} className={styles.segment} onClick={() => props.onCoarse(false)}>
							{t('documents.overlayStepFine')}
						</button>
						<button type="button" role="radio" aria-checked={setup.coarse} className={styles.segment} onClick={() => props.onCoarse(true)}>
							{t('documents.overlayStepCoarse')}
						</button>
					</div>
				</div>
				<div className={styles.adjust}>
					<div className={styles.pad} role="group" aria-label={t('documents.overlayMove')}>
						{move(0, -1, t('documents.overlayMoveUp'), faArrowUp, 'up')}
						{move(-1, 0, t('documents.overlayMoveLeft'), faArrowLeft, 'left')}
						<span className={styles.padLabel} style={{ gridArea: 'mid' }} aria-hidden="true">{t('documents.overlayMove')}</span>
						{move(1, 0, t('documents.overlayMoveRight'), faArrowRight, 'right')}
						{move(0, 1, t('documents.overlayMoveDown'), faArrowDown, 'down')}
					</div>
					<div className={styles.adjustRows}>
						{adjustRow(
							t('documents.overlayTurnLabel'),
							{ label: t('documents.overlayTurnLeft'), icon: faArrowRotateLeft, run: (event) => change(rotate(overlay.matrix, -TURN_DEGREES * step(event), centre)) },
							{ label: t('documents.overlayTurnRight'), icon: faArrowRotateRight, run: (event) => change(rotate(overlay.matrix, TURN_DEGREES * step(event), centre)) },
						)}
						{adjustRow(
							t('documents.overlayStretchAcross'),
							{ label: t('documents.overlayNarrower'), icon: faMinus, run: (event) => stretchBy(event, -1, 'across') },
							{ label: t('documents.overlayWider'), icon: faPlus, run: (event) => stretchBy(event, 1, 'across') },
						)}
						{adjustRow(
							t('documents.overlayStretchDown'),
							{ label: t('documents.overlayShorter'), icon: faMinus, run: (event) => stretchBy(event, -1, 'down') },
							{ label: t('documents.overlayTaller'), icon: faPlus, run: (event) => stretchBy(event, 1, 'down') },
						)}
					</div>
				</div>

				<div className={styles.sectionHead}>
					<span>{t('documents.overlayTint')}</span>
				</div>
				<TintSwatches t={t} tint={overlay.tint} onChange={(tint) => props.onChange({ ...overlay, tint })} />
				<div className={styles.fadeRow}>
					<span className={styles.adjustLabel}>{t('documents.overlayOpacity')}</span>
					<input
						className={styles.slider}
						type="range"
						min={10}
						max={100}
						value={percent}
						aria-label={t('documents.overlayOpacity')}
						onChange={(event) => props.onSetOpacity(Number(event.target.value) / 100)}
					/>
					<span className={styles.percent}>{percent}%</span>
				</div>
				<p className={styles.note}>{t(setup.isNew ? 'documents.overlayDraftNote' : 'documents.overlayEditNote')}</p>
			</div>
			<div className={styles.footer}>
				<button type="button" className={styles.secondary} onClick={props.onCancel}>{t('documents.overlayAlignCancel')}</button>
				<span className={styles.spacer} />
				<button type="button" className={styles.primary} onClick={props.onCommit}>
					{t(setup.isNew ? 'documents.overlayAddToLayers' : 'documents.overlaySave')}
				</button>
			</div>
		</section>
	);
}
