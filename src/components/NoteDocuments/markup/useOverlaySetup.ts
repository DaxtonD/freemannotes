import React from 'react';
import type { SheetOverlay } from './markupOverlays';

// Setting an overlay up before anyone else sees it. Picking a page in the Layers tab makes a draft
// that lives only here, on this device: it's drawn on the sheet, lined up and adjusted, and only
// "Add to layers" writes it into the version's shared markup. So nobody watches a half-aligned
// mechanical sheet slide around their screen, Cancel leaves no trace, and the whole setup is one
// step of undo instead of forty nudges.
//
// Lining up an overlay that's already in the layers works the same way on a copy: "Save" writes
// it back, Cancel leaves the shared one exactly where it was.

export type OverlaySetup = {
	overlay: SheetOverlay;
	/** A new overlay (Add to layers) or a copy of one already shared (Save). */
	isNew: boolean;
	/** Adjustment steps ten times bigger. Lives here so it survives the phone's panel closing for line-up. */
	coarse: boolean;
};

export type OverlaySetupControls = {
	setup: OverlaySetup | null;
	startNew: (overlay: SheetOverlay) => void;
	startEdit: (id: string) => void;
	change: (overlay: SheetOverlay) => void;
	setCoarse: (coarse: boolean) => void;
	commit: () => void;
	cancel: () => void;
	/** The overlays to draw: the shared ones, with the draft in place of its original (or added). */
	displayed: readonly SheetOverlay[];
};

export function useOverlaySetup(overlays: readonly SheetOverlay[], putOverlay: (overlay: SheetOverlay) => void): OverlaySetupControls {
	const [setup, setSetup] = React.useState<OverlaySetup | null>(null);
	const setupRef = React.useRef(setup);
	setupRef.current = setup;
	const overlaysRef = React.useRef(overlays);
	overlaysRef.current = overlays;
	// The step size you last chose carries on to the next overlay you set up.
	const coarseRef = React.useRef(false);

	const startNew = React.useCallback((overlay: SheetOverlay): void => {
		setSetup({ overlay, isNew: true, coarse: coarseRef.current });
	}, []);
	const startEdit = React.useCallback((id: string): void => {
		const overlay = overlaysRef.current.find((entry) => entry.id === id);
		if (overlay) setSetup({ overlay, isNew: false, coarse: coarseRef.current });
	}, []);
	const change = React.useCallback((overlay: SheetOverlay): void => {
		setSetup((current) => (current && current.overlay.id === overlay.id ? { ...current, overlay } : current));
	}, []);
	const setCoarse = React.useCallback((coarse: boolean): void => {
		coarseRef.current = coarse;
		setSetup((current) => (current ? { ...current, coarse } : current));
	}, []);
	const commit = React.useCallback((): void => {
		const current = setupRef.current;
		if (!current) return;
		putOverlay(current.overlay);
		setSetup(null);
	}, [putOverlay]);
	const cancel = React.useCallback((): void => setSetup(null), []);

	// Someone removed the shared overlay this is a copy of: there's nothing left to save it over.
	const editingGone = Boolean(setup && !setup.isNew && !overlays.some((overlay) => overlay.id === setup.overlay.id));
	React.useEffect(() => {
		if (editingGone) setSetup(null);
	}, [editingGone]);

	const displayed = React.useMemo<readonly SheetOverlay[]>(() => {
		if (!setup) return overlays;
		const draft = setup.overlay;
		return setup.isNew ? [...overlays, draft] : overlays.map((overlay) => (overlay.id === draft.id ? draft : overlay));
	}, [overlays, setup]);

	return { setup, startNew, startEdit, change, setCoarse, commit, cancel, displayed };
}
