import React from 'react';
import type { Point } from './markupOverlays';
import type { OverlayAlignMarks as Marks } from './useOverlayAlign';
import styles from './OverlayAlign.module.css';

// Where you've tapped so far while lining up an overlay, so a pick isn't a leap of faith. A and B on
// the overlay are open rings; where they belong on the sheet are filled ones, with a dashed line from
// each pick to its partner, which is the move the overlay is about to make. All in the overlay's
// tint, matching the guide's chips. Drawn in screen pixels so they stay the same size at any zoom.

const LABELS = ['A', 'B'] as const;
const RING = 9;

type OverlayAlignMarksProps = {
	marks: Marks;
	pageWidth: number;
	cssWidth: number;
	cssHeight: number;
};

export function OverlayAlignMarks(props: OverlayAlignMarksProps): React.JSX.Element {
	const { marks, cssWidth, cssHeight } = props;
	const scale = props.pageWidth > 0 ? cssWidth / props.pageWidth : 1;
	const at = (point: Point): Point => ({ x: point.x * scale, y: point.y * scale });
	return (
		<svg
			className={styles.marks}
			width={cssWidth}
			height={cssHeight}
			viewBox={`0 0 ${cssWidth} ${cssHeight}`}
			style={{ '--align-color': marks.color } as React.CSSProperties}
			aria-hidden="true"
		>
			{marks.to.map((point, index) => {
				const from = marks.from[index];
				if (!from) return null;
				const start = at(from);
				const end = at(point);
				return (
					<g key={`link-${index}`}>
						<line className={styles.linkHalo} x1={start.x} y1={start.y} x2={end.x} y2={end.y} />
						<line className={styles.link} x1={start.x} y1={start.y} x2={end.x} y2={end.y} />
					</g>
				);
			})}
			{marks.from.map((point, index) => <Marker key={`overlay-${index}`} at={at(point)} label={LABELS[index]} on="overlay" />)}
			{marks.to.map((point, index) => <Marker key={`sheet-${index}`} at={at(point)} label={LABELS[index]} on="sheet" />)}
		</svg>
	);
}

function Marker(props: { at: Point; label: string; on: 'overlay' | 'sheet' }): React.JSX.Element {
	// Ticks stop short of the centre so the exact point picked stays visible under the mark.
	const ticks = `M ${-RING - 5} 0 H -4 M 4 0 H ${RING + 5} M 0 ${-RING - 5} V -4 M 0 4 V ${RING + 5}`;
	return (
		<g transform={`translate(${props.at.x} ${props.at.y})`} data-align-mark={`${props.on}-${props.label}`}>
			<circle className={styles.ringHalo} r={RING} />
			<path className={styles.tickHalo} d={ticks} />
			<circle className={props.on === 'sheet' ? `${styles.ring} ${styles.ringFilled}` : styles.ring} r={RING} />
			<path className={styles.tick} d={ticks} />
			<g transform={`translate(${RING - 1} ${-RING - 15})`}>
				<rect className={styles.badge} width={15} height={15} rx={4} />
				<text className={styles.badgeText} x={7.5} y={11.25} textAnchor="middle">{props.label}</text>
			</g>
		</g>
	);
}
