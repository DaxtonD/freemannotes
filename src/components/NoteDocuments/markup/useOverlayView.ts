import React from 'react';
import { DEFAULT_OVERLAY_VIEW, parseOverlayView, serializeOverlayView, type OverlayView } from './markupOverlays';

// How faded each sheet overlay is and whether it's shown: this device's, not everyone's, like the
// layer view. Kept per user and per document version, so one person's half-faded mechanical sheet
// isn't someone else's, and a new revision starts clean.

const KEY_PREFIX = 'freemannotes.overlayView.v1';

function read(key: string | null): OverlayView {
	if (!key || typeof window === 'undefined') return DEFAULT_OVERLAY_VIEW;
	try {
		return parseOverlayView(window.localStorage.getItem(key));
	} catch {
		return DEFAULT_OVERLAY_VIEW;
	}
}

export function useOverlayView(userId: string | null | undefined, versionId: string | null | undefined): {
	view: OverlayView;
	setHidden: (id: string, hidden: boolean) => void;
	setOpacity: (id: string, opacity: number) => void;
} {
	const key = versionId ? `${KEY_PREFIX}:${userId || 'anonymous'}:${versionId}` : null;
	const [state, setState] = React.useState<{ key: string | null; view: OverlayView }>(() => ({ key, view: read(key) }));
	// A different version (or person) reads its own view.
	const view = state.key === key ? state.view : read(key);
	if (state.key !== key) setState({ key, view });

	const update = React.useCallback((change: (current: OverlayView) => OverlayView): void => {
		setState((current) => {
			const next = change(current.view);
			if (current.key && typeof window !== 'undefined') {
				try {
					window.localStorage.setItem(current.key, serializeOverlayView(next));
				} catch {
					// Storage full or blocked: the view still holds for this session.
				}
			}
			return { key: current.key, view: next };
		});
	}, []);

	const setHidden = React.useCallback((id: string, hidden: boolean): void => {
		update((current) => {
			const next = new Set(current.hidden);
			if (hidden) next.add(id);
			else next.delete(id);
			return { ...current, hidden: next };
		});
	}, [update]);

	const setOpacity = React.useCallback((id: string, opacity: number): void => {
		update((current) => ({ ...current, opacity: new Map(current.opacity).set(id, opacity) }));
	}, [update]);

	return { view, setHidden, setOpacity };
}
