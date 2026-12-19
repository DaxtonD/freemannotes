import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
	faArrowPointer,
	faCommentDots,
	faEraser,
	faFillDrip,
	faFont,
	faHighlighter,
	faListOl,
	faPen,
	faShapes,
	faStamp,
} from '@fortawesome/free-solid-svg-icons';
import { cloudPath, rectCloudPoints } from './markupGeometry';
import type { CloudShape } from './markupPrefs';
import { SHAPE_KINDS, lineDashArray, type LineStyle, type MarkupTool, type ShapeKind } from './markupTypes';

// What both tool bars are made of: the icons, the table of tools, and the small sets of choices.
// MarkupToolbar is the long bar (desktop, and PDF markup on a phone); MarkupPhoneBar is the one-row
// bar a phone gets in a drawing.

export type IconKind =
	| 'line'
	| 'arrow'
	| 'rect'
	| 'roundedRect'
	| 'ellipse'
	| 'shapes'
	| 'triangle'
	| 'diamond'
	| 'polygon'
	| 'polyline'
	| 'cloudRect'
	| 'cloudFreeform'
	| 'callout'
	| 'move'
	| 'measureLength'
	| 'measurePath'
	| 'measureArea'
	| 'wire'
	| 'wireSquare'
	| 'wireStraight'
	| 'rails';

// The cloud icons are drawn with the same scallop code as the real thing.
const CLOUD_RECT_ICON = cloudPath(rectCloudPoints({ x: 2.5, y: 3.5, w: 11, h: 9 }), 3.2);
const CLOUD_FREEFORM_ICON = cloudPath([3, 9.5, 5, 3.5, 11, 3, 13.5, 8, 9.5, 13, 4, 12.5], 3.2);

/** Two overlapping squares, the solid one on top (front) or underneath (back). */
export function StackIcon(props: { front: boolean }): React.JSX.Element {
	const back = <rect x="2" y="2" width="8.5" height="8.5" rx="1.2" fill={props.front ? 'none' : 'currentColor'} />;
	const front = <rect x="5.5" y="5.5" width="8.5" height="8.5" rx="1.2" fill={props.front ? 'currentColor' : 'none'} />;
	return (
		<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
			{back}
			{front}
		</svg>
	);
}

export function ShapeIcon(props: { kind: IconKind }): React.JSX.Element {
	const { kind } = props;
	return (
		<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
			{kind === 'line' ? <line x1="3" y1="13" x2="13" y2="3" /> : null}
			{kind === 'arrow' ? (
				<>
					<line x1="3" y1="13" x2="12" y2="4" />
					<polyline points="6.5,3.5 12.5,3.5 12.5,9.5" />
				</>
			) : null}
			{kind === 'rect' ? <rect x="2.5" y="4" width="11" height="8" rx="0.5" /> : null}
			{kind === 'ellipse' ? <ellipse cx="8" cy="8" rx="5.5" ry="4.2" /> : null}
			{kind === 'roundedRect' ? <rect x="2.5" y="4" width="11" height="8" rx="2.6" /> : null}
			{/* The Shapes tool itself: a triangle tucked behind a diamond. */}
			{kind === 'shapes' ? (
				<>
					<polygon points="5.5,2.5 10,10 1,10" />
					<polygon points="11,6 14.5,9.75 11,13.5 7.5,9.75" />
				</>
			) : null}
			{kind === 'triangle' ? <polygon points="8,2.5 14,13 2,13" /> : null}
			{kind === 'diamond' ? <polygon points="8,2 14,8 8,14 2,8" /> : null}
			{kind === 'polygon' ? <polygon points="8,2.5 13.5,6.5 11.5,13 4.5,13 2.5,6.5" /> : null}
			{kind === 'polyline' ? <polyline points="2.5,12.5 5.5,4.5 10,10.5 13.5,3.5" /> : null}
			{kind === 'cloudRect' ? <path d={CLOUD_RECT_ICON} strokeWidth="1.4" /> : null}
			{kind === 'cloudFreeform' ? <path d={CLOUD_FREEFORM_ICON} strokeWidth="1.4" /> : null}
			{kind === 'callout' ? (
				<>
					<rect x="6.5" y="2.5" width="7.5" height="6" rx="0.8" />
					<line x1="6.5" y1="8.5" x2="2.8" y2="13.2" />
					<polyline points="2.5,10.2 2.5,13.5 5.8,13.5" />
				</>
			) : null}
			{kind === 'measureLength' ? (
				<>
					<line x1="2.5" y1="9.5" x2="13.5" y2="9.5" />
					<line x1="2.5" y1="6.5" x2="2.5" y2="12.5" />
					<line x1="13.5" y1="6.5" x2="13.5" y2="12.5" />
				</>
			) : null}
			{kind === 'measurePath' ? (
				<>
					<polyline points="2.5,12.5 6,5 10,10 13.5,3.5" />
					<circle cx="6" cy="5" r="1.2" fill="currentColor" />
					<circle cx="10" cy="10" r="1.2" fill="currentColor" />
				</>
			) : null}
			{kind === 'measureArea' ? <polygon points="3,12.5 4.5,4 12,3 13.5,11" fill="currentColor" fillOpacity="0.25" /> : null}
			{/* A wire: a square run between two terminals. */}
			{kind === 'wire' ? (
				<>
					<polyline points="3.5,12.5 8,12.5 8,3.5 12.5,3.5" />
					<circle cx="2.6" cy="12.5" r="1.6" fill="currentColor" />
					<circle cx="13.4" cy="3.5" r="1.6" fill="currentColor" />
				</>
			) : null}
			{kind === 'wireSquare' ? <polyline points="2.5,12.5 8,12.5 8,3.5 13.5,3.5" /> : null}
			{kind === 'wireStraight' ? <line x1="2.5" y1="12.5" x2="13.5" y2="3.5" /> : null}
			{/* Rails: two uprights with a rung between them. */}
			{kind === 'rails' ? <path d="M3.5 2.5V13.5M12.5 2.5V13.5M3.5 8H12.5" /> : null}
			{kind === 'move' ? (
				<>
					<circle cx="4" cy="12" r="2.2" />
					<line x1="5.8" y1="10.2" x2="12" y2="4" strokeDasharray="2 1.8" strokeLinecap="butt" />
					<polyline points="8.5,3.5 12.5,3.5 12.5,7.5" />
				</>
			) : null}
		</svg>
	);
}

export type ToolEntry = { tool: MarkupTool; labelKey: string; shortcut: string; icon: React.ReactNode };

// Desktop shortcut letters are shown in the tooltips, so people find them without a manual.
export const TOOLS: readonly ToolEntry[] = [
	{ tool: 'select', labelKey: 'documents.markupSelect', shortcut: 'V', icon: <FontAwesomeIcon icon={faArrowPointer} /> },
	{ tool: 'pen', labelKey: 'documents.markupPen', shortcut: 'P', icon: <FontAwesomeIcon icon={faPen} /> },
	{ tool: 'highlighter', labelKey: 'documents.markupHighlighter', shortcut: 'H', icon: <FontAwesomeIcon icon={faHighlighter} /> },
	{ tool: 'eraser', labelKey: 'documents.markupEraser', shortcut: 'E', icon: <FontAwesomeIcon icon={faEraser} /> },
	{ tool: 'line', labelKey: 'documents.markupLine', shortcut: 'L', icon: <ShapeIcon kind="line" /> },
	{ tool: 'arrow', labelKey: 'documents.markupArrow', shortcut: 'A', icon: <ShapeIcon kind="arrow" /> },
	{ tool: 'rect', labelKey: 'documents.markupRectangle', shortcut: 'R', icon: <ShapeIcon kind="rect" /> },
	{ tool: 'ellipse', labelKey: 'documents.markupEllipse', shortcut: 'O', icon: <ShapeIcon kind="ellipse" /> },
	{ tool: 'shape', labelKey: 'documents.markupShapes', shortcut: 'X', icon: <ShapeIcon kind="shapes" /> },
	// G, as in Photoshop. Only drawings offer it (DrawingCanvas.tsx), so the key lives there too.
	{ tool: 'bucket', labelKey: 'documents.markupBucket', shortcut: 'G', icon: <FontAwesomeIcon icon={faFillDrip} /> },
	{ tool: 'text', labelKey: 'documents.markupText', shortcut: 'T', icon: <FontAwesomeIcon icon={faFont} /> },
	{ tool: 'cloud', labelKey: 'documents.markupCloud', shortcut: 'C', icon: <ShapeIcon kind="cloudRect" /> },
	{ tool: 'callout', labelKey: 'documents.markupCallout', shortcut: 'K', icon: <ShapeIcon kind="callout" /> },
	{ tool: 'comment', labelKey: 'documents.markupComment', shortcut: 'N', icon: <FontAwesomeIcon icon={faCommentDots} /> },
	{ tool: 'move', labelKey: 'documents.markupMove', shortcut: 'M', icon: <ShapeIcon kind="move" /> },
	{ tool: 'stamp', labelKey: 'documents.markupStamp', shortcut: 'S', icon: <FontAwesomeIcon icon={faStamp} /> },
	{ tool: 'symbol', labelKey: 'documents.markupSymbol', shortcut: 'Y', icon: <FontAwesomeIcon icon={faShapes} /> },
	// J, as in join: W was already the measured path.
	{ tool: 'wire', labelKey: 'documents.markupWire', shortcut: 'J', icon: <ShapeIcon kind="wire" /> },
	{ tool: 'length', labelKey: 'documents.markupLength', shortcut: 'D', icon: <ShapeIcon kind="measureLength" /> },
	{ tool: 'path', labelKey: 'documents.markupPath', shortcut: 'W', icon: <ShapeIcon kind="measurePath" /> },
	{ tool: 'area', labelKey: 'documents.markupArea', shortcut: 'Q', icon: <ShapeIcon kind="measureArea" /> },
	{ tool: 'count', labelKey: 'documents.markupCount', shortcut: 'U', icon: <FontAwesomeIcon icon={faListOl} /> },
];

export const toolEntry = (tool: MarkupTool): ToolEntry => TOOLS.find((entry) => entry.tool === tool) ?? TOOLS[0];

export const SHAPE_OPTIONS: ReadonlyArray<{ kind: ShapeKind; labelKey: string; icon: IconKind }> = SHAPE_KINDS.map((kind) => ({
	kind,
	labelKey: `documents.markupShape${kind.charAt(0).toUpperCase()}${kind.slice(1)}`,
	icon: kind,
}));

export const CLOUD_SHAPE_OPTIONS: ReadonlyArray<{ shape: CloudShape; labelKey: string; icon: IconKind }> = [
	{ shape: 'rect', labelKey: 'documents.markupCloudRect', icon: 'cloudRect' },
	{ shape: 'freeform', labelKey: 'documents.markupCloudFreeform', icon: 'cloudFreeform' },
];

// On-screen size of the width choices, so thin/medium/thick read at a glance.
export const PEN_DOTS = [4, 7, 11];
export const HIGHLIGHTER_DOTS = [8, 12, 17];
export const TEXT_GLYPHS = [11, 13, 16, 19];
// Near-black stamps would vanish on the dark tool bar; their chip uses the bar's own text colour.
export const chipColor = (color: string): string => (color === '#111827' ? 'var(--color-text)' : color);

export const LINE_STYLE_CHOICES: ReadonlyArray<{ dash: LineStyle | null; labelKey: string }> = [
	{ dash: null, labelKey: 'documents.markupLineSolid' },
	{ dash: 'dashed', labelKey: 'documents.markupLineDashed' },
	{ dash: 'dotted', labelKey: 'documents.markupLineDotted' },
];

/** A short line in the bar's own colour, drawn the way the choice draws (lineDashArray). */
export function LineStyleIcon(props: { dash: LineStyle | null }): React.JSX.Element {
	const dashArray = lineDashArray(props.dash, 2);
	return (
		<svg width="24" height="10" viewBox="0 0 24 10" aria-hidden="true">
			<line x1="2" y1="5" x2="22" y2="5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeDasharray={dashArray ? dashArray.join(' ') : undefined} />
		</svg>
	);
}
