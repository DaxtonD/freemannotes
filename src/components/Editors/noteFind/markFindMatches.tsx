import React from 'react';
import { findTextMatches } from '../../../core/noteFind';

// The search marks in a checklist row that isn't being edited. Those rows are plain React, built from
// the item's rich text (bold, links, @mentions), so the marks are added here by splitting the text
// pieces, in reading order, the same way the rich-text editors' decorations do it. A row being
// edited is a small rich-text editor and gets the decorations instead (noteFindMarks.ts).
//
// A match that straddles two differently formatted pieces ("fil" bold, "ter" plain) isn't marked
// here; the find bar still counts it, and stepping to it scrolls to its row.

export function markFindMatches(content: React.ReactNode, query: string, currentLocal: number | null): React.ReactNode {
	if (!String(query ?? '').trim()) return content;
	let counter = 0;
	const walk = (node: React.ReactNode, key: string): React.ReactNode => {
		if (typeof node === 'string') {
			const matches = findTextMatches(node, query);
			if (matches.length === 0) return node;
			const pieces: React.ReactNode[] = [];
			let cursor = 0;
			matches.forEach((match, index) => {
				if (match.start > cursor) pieces.push(node.slice(cursor, match.start));
				const isCurrent = counter === currentLocal;
				counter += 1;
				pieces.push(<span key={`${key}-m${index}`} className={isCurrent ? 'note-find-mark is-current' : 'note-find-mark'}>{node.slice(match.start, match.end)}</span>);
				cursor = match.end;
			});
			if (cursor < node.length) pieces.push(node.slice(cursor));
			return <React.Fragment key={key}>{pieces}</React.Fragment>;
		}
		if (Array.isArray(node)) {
			return node.map((child, index) => <React.Fragment key={`${key}-${index}`}>{walk(child, `${key}-${index}`)}</React.Fragment>);
		}
		if (React.isValidElement<{ children?: React.ReactNode }>(node) && node.props.children !== undefined) {
			return React.cloneElement(node, undefined, walk(node.props.children, `${key}-c`));
		}
		return node;
	};
	return walk(content, 'f');
}
