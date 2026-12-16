import React from 'react';
import { createMarkupId, type Markup } from './markupTypes';
import { newRails, railsPlacement, railsWeight } from './rails';
import { visiblePageRegion } from '../sheet/visiblePageRegion';

// The Wire tool's "Add rails" (drawings release 4b): a rail pair in the biggest clear part of the
// page in view, then selected, so its handles say straight away that it moves and resizes. Shared
// by the PDF viewer and drawings.

export function useAddRails(args: {
	scrollerRef: React.RefObject<HTMLElement | null>;
	sizeOf: (page: number) => { width: number; height: number } | undefined;
	/** What's on the visible layers: what the new pair has to keep clear of, and whose weight it matches. */
	items: readonly Markup[];
	color: string;
	penWidth: number;
	add: (markup: Markup) => void;
	/** The pair is down: pick it (and the select tool) so it can be moved and resized at once. */
	onPlaced: (id: string) => void;
}): () => void {
	const latest = React.useRef(args);
	latest.current = args;
	return React.useCallback((): void => {
		const { scrollerRef, sizeOf, items, color, penWidth, add, onPlaced } = latest.current;
		const scroller = scrollerRef.current;
		if (!scroller) return;
		const view = visiblePageRegion(scroller, sizeOf);
		if (!view) return;
		const onPage = items.filter((item) => item.page === view.page);
		const pair = newRails({
			id: createMarkupId(),
			page: view.page,
			box: railsPlacement(view.region, onPage, view.size),
			color,
			width: railsWeight(onPage, penWidth),
			now: Date.now(),
		});
		add(pair);
		onPlaced(pair.id);
	}, []);
}
