import React from 'react';
import { findTextMatches } from '../../../core/noteFind';
import styles from './TitleFindOverlay.module.css';

// Search marks on a note's title. The title is a <textarea>, and nothing can be drawn inside one, so
// this is a see-through copy of it laid exactly on top: same box, same font, same wrapping, invisible
// text, and only the marks showing. It ignores the pointer, so typing and selecting in the title
// work as if it weren't there.
//
// Sibling of the textarea inside the same parent: the textarea's offsetLeft/offsetTop and this
// box's absolute position are then measured from the same positioned ancestor.

type TitleFindOverlayProps = {
	fieldRef: React.RefObject<HTMLElement | null>;
	text: string;
	query: string;
	/** Which of the title's own matches is current, or null. */
	currentLocal: number | null;
};

const COPIED_PROPERTIES = [
	'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'wordSpacing', 'lineHeight',
	'textTransform', 'textIndent', 'textAlign', 'whiteSpace', 'overflowWrap', 'wordBreak', 'tabSize',
	'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
	'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'boxSizing',
] as const;

export function TitleFindOverlay(props: TitleFindOverlayProps): React.JSX.Element | null {
	const { fieldRef, text, query, currentLocal } = props;
	const [box, setBox] = React.useState<React.CSSProperties | null>(null);

	React.useLayoutEffect(() => {
		const field = fieldRef.current;
		if (!field || typeof window === 'undefined') return undefined;
		const measure = (): void => {
			const computed = window.getComputedStyle(field);
			const next: Record<string, string | number> = {
				left: field.offsetLeft,
				top: field.offsetTop,
				width: field.offsetWidth,
				height: field.offsetHeight,
			};
			for (const property of COPIED_PROPERTIES) next[property] = computed[property];
			setBox(next as React.CSSProperties);
		};
		measure();
		const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
		observer?.observe(field);
		window.addEventListener('resize', measure);
		return () => {
			observer?.disconnect();
			window.removeEventListener('resize', measure);
		};
	}, [fieldRef, text]);

	const matches = React.useMemo(() => findTextMatches(text, query), [query, text]);
	if (!box || matches.length === 0) return null;
	const pieces: React.ReactNode[] = [];
	let cursor = 0;
	matches.forEach((match, index) => {
		if (match.start > cursor) pieces.push(text.slice(cursor, match.start));
		pieces.push(
			<span key={index} className={index === currentLocal ? 'note-find-mark is-current' : 'note-find-mark'}>
				{text.slice(match.start, match.end)}
			</span>
		);
		cursor = match.end;
	});
	if (cursor < text.length) pieces.push(text.slice(cursor));
	return <div className={styles.overlay} style={box} aria-hidden="true">{pieces}</div>;
}
