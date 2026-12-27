import React from 'react';

// ── Closing a window by clicking beside it, and only that ───────────────────────────────────────
//
// A click goes to the nearest element that holds both ends of it: where the button went down and
// where it came up. So selecting text in a field inside a window and letting go past the window's
// edge is a click on the backdrop, and a backdrop that closes on any click of its own closed the
// window mid-selection (the Change password fields, 2026-12-27). Only a press that went down on the
// backdrop itself, and came up there, closes it.

type Target = { target: EventTarget | null; currentTarget: EventTarget | null };

export function createBackdropDismiss(onDismiss: () => void) {
	let downOnBackdrop = false;
	return {
		onPointerDown(event: Target): void {
			downOnBackdrop = event.target === event.currentTarget;
		},
		onClick(event: Target): void {
			const started = downOnBackdrop;
			downOnBackdrop = false;
			if (!started || event.target !== event.currentTarget) return;
			onDismiss();
		},
	};
}

/** `onPointerDown` and `onClick` for a window's backdrop element; spread them onto it. */
export function useBackdropDismiss(onDismiss: () => void): { onPointerDown: (event: React.PointerEvent<HTMLElement>) => void; onClick: (event: React.MouseEvent<HTMLElement>) => void } {
	const onDismissRef = React.useRef(onDismiss);
	onDismissRef.current = onDismiss;
	return React.useMemo(() => {
		const handlers = createBackdropDismiss(() => onDismissRef.current());
		return {
			onPointerDown: (event) => handlers.onPointerDown(event),
			onClick: (event) => handlers.onClick(event),
		};
	}, []);
}
