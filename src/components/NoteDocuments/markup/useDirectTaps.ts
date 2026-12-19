import React from 'react';
import { isMediaDockTabTap } from '../../Editors/mediaDockTabs';

// Presses a button the moment a finger lifts off it, without waiting for the browser's click.
//
// Chrome on Android sometimes never sends that click: the tap right after a drag, or one inside
// something that scrolls, gets touchstart and touchend on the right button and then nothing, and
// it takes a second tap. The note editor's attachments sheet has had this twice (CLAUDE.md, "Media
// Sheet"); here it showed up as the first tap after drawing something being ignored. Same cure: one
// handler on the container, in the bubble phase, so a control with a touch handler of its own can
// still keep its touches to itself.

/** Spread onto the container. Only buttons, only touch, only a finger that stayed put. */
export function useDirectTaps(): Pick<React.DOMAttributes<HTMLElement>, 'onTouchStart' | 'onTouchEnd' | 'onTouchCancel'> {
	const startRef = React.useRef<{ x: number; y: number; button: HTMLButtonElement | null } | null>(null);
	return React.useMemo(() => ({
		onTouchStart: (event) => {
			const touch = event.touches.length === 1 ? event.touches[0] : undefined;
			const button = event.target instanceof Element ? event.target.closest('button') : null;
			startRef.current = touch ? { x: touch.clientX, y: touch.clientY, button } : null;
		},
		onTouchEnd: (event) => {
			const start = startRef.current;
			startRef.current = null;
			const button = start?.button;
			if (!start || !button || button.disabled || !isMediaDockTabTap(start, event.changedTouches[0])) return;
			// A colour picker opened from the bar is a portal: its touches bubble here through React,
			// but its buttons aren't ours.
			if (!event.currentTarget.contains(button)) return;
			// Or the browser may send its own click after all, and press it twice.
			if (event.cancelable) event.preventDefault();
			button.click();
		},
		onTouchCancel: () => {
			startRef.current = null;
		},
	}), []);
}
