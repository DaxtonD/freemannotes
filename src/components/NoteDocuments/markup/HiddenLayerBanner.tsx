import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCircleHalfStroke, faEyeSlash } from '@fortawesome/free-solid-svg-icons';
import type { HiddenLayerNoticeView } from './useHiddenLayerNotices';
import styles from './HiddenLayers.module.css';

// "Dean is drawing on Base, which you've hidden. [Show Base] [Dismiss]" over the page, when a
// collaborator's work lands on a layer you've taken off it (useHiddenLayerNotices), or "...which
// you've faded to 20%. [Base to full]" for one faded past FADED_NOTICE_OPACITY. It pulses as it
// arrives, and so does the tool bar's layer chip. It never changes a layer by itself.

type Translate = (key: string) => string;

export function HiddenLayerBanner(props: {
	notice: HiddenLayerNoticeView;
	t: Translate;
	onShow: () => void;
	onDismiss: () => void;
	/** How far from the top to sit, when something else lives up there (a drawing's floating undo). */
	top?: number;
}): React.JSX.Element {
	const { notice, t } = props;
	const faded = notice.reason === 'faded';
	const who = notice.who ?? t('documents.markupHiddenLayerSomeone');
	const template = t(faded
		? (notice.live ? 'documents.markupFadedLayerLive' : 'documents.markupFadedLayerAway')
		: (notice.live ? 'documents.markupHiddenLayerLive' : 'documents.markupHiddenLayerAway'))
		.replace('{percent}', String(notice.opacityPercent));
	// The layer's name goes in as an element (its colour dot and bold name), so split round it.
	const [before, after = ''] = template.split('{layer}');
	const layerName = (
		<span className={styles.layerName}>
			<span
				className={`${styles.dot}${notice.layerColor ? '' : ` ${styles.dotEmpty}`}`}
				style={notice.layerColor ? { background: notice.layerColor } : undefined}
				aria-hidden="true"
			/>
			<span className={styles.layerNameText}>{notice.layerName}</span>
		</span>
	);
	const showLabel = t(faded ? 'documents.markupFadedLayerFull' : 'documents.markupHiddenLayerShow').replace('{layer}', notice.layerName);

	return (
		<div
			// A new notice is a new element, so it slides in and pulses again.
			key={notice.seq}
			className={styles.banner}
			role="status"
			aria-live="polite"
			style={props.top != null ? ({ '--hidden-layer-banner-top': `${props.top}px` } as React.CSSProperties) : undefined}
			data-hidden-layer-banner=""
		>
			<span className={styles.ring} aria-hidden="true" />
			<p className={styles.message}>
				<FontAwesomeIcon icon={faded ? faCircleHalfStroke : faEyeSlash} className={styles.messageIcon} />
				<span>
					{before.replace('{name}', who)}
					{layerName}
					{after.replace('{name}', who)}
				</span>
			</p>
			<div className={styles.actions}>
				<button type="button" className={styles.dismiss} onClick={props.onDismiss}>
					{t('documents.markupHiddenLayerDismiss')}
				</button>
				<button type="button" className={styles.show} onClick={props.onShow} title={showLabel}>
					{showLabel}
				</button>
			</div>
		</div>
	);
}
