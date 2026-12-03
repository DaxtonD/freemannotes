import React from 'react';
import { MARKUP_LAYER_VIEW_KEY_PREFIX } from '../../../core/markupSync';
import {
	DEFAULT_LAYER_VIEW,
	normalizeLayerView,
	normalizeLayerViewStore,
	putLayerView,
	type LayerViewStore,
	type MarkupLayerView,
} from './markupLayers';

// Your own view of a print's layers: which one you're drawing on, what you've hidden, how faded
// each one is, and solo. Saved on this device per print version and never synced, because fading
// lighting so you can plan power is your business, not everyone else's. Wiped at sign-out
// (core/markupSync.ts), like the markup itself.

function storageKey(userId: string | null): string {
	return `${MARKUP_LAYER_VIEW_KEY_PREFIX}${userId || 'signed-out'}`;
}

function readStore(userId: string | null): LayerViewStore {
	try {
		return normalizeLayerViewStore(JSON.parse(window.localStorage.getItem(storageKey(userId)) || 'null'));
	} catch {
		return {};
	}
}

/** The saved view for one version; also read by the export menu, which leaves hidden layers out. */
export function readSavedLayerView(versionId: string | null, userId: string | null): MarkupLayerView {
	if (!versionId || typeof window === 'undefined') return DEFAULT_LAYER_VIEW;
	const saved = readStore(userId)[versionId];
	return saved ? normalizeLayerView(saved) : DEFAULT_LAYER_VIEW;
}

function saveLayerView(versionId: string, userId: string | null, view: MarkupLayerView): void {
	try {
		window.localStorage.setItem(storageKey(userId), JSON.stringify(putLayerView(readStore(userId), versionId, view, Date.now())));
	} catch {
		// Storage blocked or full: the view still holds until the viewer closes.
	}
}

type Held = { versionId: string | null; userId: string | null; view: MarkupLayerView };

// The opacity slider changes the view on every step of a drag, and each save rewrites the whole
// store, so saving waits until the drag stops. It's a "they stopped moving it" pause, not a guess
// about the network, and anything still waiting is written when the viewer closes.
const SAVE_DELAY_MS = 300;

export function useMarkupLayerView(
	versionId: string | null,
	userId: string | null,
): [MarkupLayerView, (change: (current: MarkupLayerView) => MarkupLayerView) => void] {
	const [held, setHeld] = React.useState<Held>(() => ({ versionId, userId, view: readSavedLayerView(versionId, userId) }));
	let current = held;
	if (held.versionId !== versionId || held.userId !== userId) {
		// Another version opened in the same viewer: its own saved view, read during this render so
		// the first paint is already right rather than flashing the previous print's layers.
		current = { versionId, userId, view: readSavedLayerView(versionId, userId) };
		setHeld(current);
	}
	const heldRef = React.useRef(current);
	heldRef.current = current;
	const pendingRef = React.useRef<{ timer: ReturnType<typeof setTimeout>; save: () => void } | null>(null);

	const flush = React.useCallback((): void => {
		const pending = pendingRef.current;
		if (!pending) return;
		pendingRef.current = null;
		clearTimeout(pending.timer);
		pending.save();
	}, []);

	const update = React.useCallback((change: (view: MarkupLayerView) => MarkupLayerView): void => {
		const before = heldRef.current;
		const view = normalizeLayerView(change(before.view));
		const next = { ...before, view };
		heldRef.current = next;
		setHeld(next);
		const { versionId: savedVersion, userId: savedUser } = before;
		if (!savedVersion) return;
		if (pendingRef.current) clearTimeout(pendingRef.current.timer);
		const save = (): void => saveLayerView(savedVersion, savedUser, view);
		pendingRef.current = { save, timer: setTimeout(flush, SAVE_DELAY_MS) };
	}, [flush]);

	// A different print, or the viewer closing: whatever is still waiting belongs to the old one.
	React.useEffect(() => flush, [flush, versionId, userId]);

	return [current.view, update];
}
