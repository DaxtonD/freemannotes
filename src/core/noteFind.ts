// "Find in note": marking what a global search found when a note is opened from its results, and
// stepping between the matches. The pure parts live here (tests/note-find.test.js); the marks are
// drawn by noteFindMarks.ts (rich text), markFindMatches.tsx (checklist rows) and
// TitleFindOverlay.tsx (the title), and NoteEditor ties them together.
//
// Matching is deliberately the same rule as the search results' own highlighting
// (SearchHighlight.tsx): the query trimmed, case ignored, every non-overlapping occurrence. So the
// note marks exactly what the result snippet marked.

import { getCollapsibleHeadingMeta } from './collapsibleRichHeadings';

export type TextMatch = { start: number; end: number };

/**
 * Lower-cases one character at a time, keeping the length: plain toLowerCase can turn one character
 * into two ("İ" becomes "i̇"), and then every position after it would point at the wrong letter.
 */
function lowerSameLength(text: string): string {
	let out = '';
	for (const char of text) {
		const lower = char.toLowerCase();
		out += lower.length === char.length ? lower : char;
	}
	return out;
}

/** Every place `query` occurs in `text`, case ignored, left to right, never overlapping. */
export function findTextMatches(text: string, query: string): TextMatch[] {
	const needle = lowerSameLength(String(query ?? '').trim());
	const source = String(text ?? '');
	if (!needle || !source) return [];
	const haystack = lowerSameLength(source);
	const matches: TextMatch[] = [];
	let cursor = 0;
	for (;;) {
		const index = haystack.indexOf(needle, cursor);
		if (index === -1) break;
		matches.push({ start: index, end: index + needle.length });
		cursor = index + needle.length;
	}
	return matches;
}

/** One stretch of the note in reading order (the title, the body, one checklist item) and its match count. */
export type FindSegment = { key: string; count: number };

/** Which segment the n-th match (0-based, over the whole note) falls in, and which of that segment's it is. */
export function locateFindMatch(segments: readonly FindSegment[], index: number): { key: string; local: number } | null {
	if (index < 0) return null;
	let remaining = index;
	for (const segment of segments) {
		if (remaining < segment.count) return { key: segment.key, local: remaining };
		remaining -= segment.count;
	}
	return null;
}

export function totalFindMatches(segments: readonly FindSegment[]): number {
	return segments.reduce((sum, segment) => sum + Math.max(0, segment.count), 0);
}

/** The next or previous match, wrapping round at either end. */
export function stepFindIndex(current: number, total: number, direction: 1 | -1): number {
	if (total <= 0) return 0;
	return (((current + direction) % total) + total) % total;
}

type BlockLike = Parameters<typeof getCollapsibleHeadingMeta>[0];

/**
 * The collapsed headings that hide a match: every collapsed collapsible heading that has a block
 * containing a match inside its section, at any depth. Opening exactly these (and only for this
 * visit) makes every match reachable without touching sections that don't hold one.
 *
 * A match in a heading's own text only needs the headings above it open, not the heading itself:
 * collapsing a heading hides what follows it, never the heading.
 */
export function collapsedHeadingsHidingMatches(
	blocks: readonly BlockLike[],
	blockHasMatch: (index: number) => boolean,
	isCollapsed: (collapseId: string) => boolean,
): string[] {
	const open: Array<{ level: number; collapseId: string }> = [];
	const toOpen = new Set<string>();
	blocks.forEach((block, index) => {
		const meta = getCollapsibleHeadingMeta(block);
		if (meta.collapsible && meta.level != null) {
			while (open.length > 0 && open[open.length - 1].level >= meta.level) open.pop();
		}
		if (blockHasMatch(index)) {
			for (const heading of open) {
				if (isCollapsed(heading.collapseId)) toOpen.add(heading.collapseId);
			}
		}
		if (meta.collapsible && meta.level != null && meta.collapseId) {
			open.push({ level: meta.level, collapseId: meta.collapseId });
		}
	});
	return Array.from(toOpen);
}
