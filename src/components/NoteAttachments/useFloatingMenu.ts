import React from 'react';

// The behaviour of a small menu that opens from a button on an attachment: the documents' "download
// or share" menu, and the "···" menu on gallery cards. It came out of DocumentShareMenu so both
// behave exactly alike.
//
// "Floating" draws the menu over the page (a portal, placed by fixed position) instead of under the
// button's own box. Cards clip whatever overflows them and lists scroll, so anything in a card or a
// list floats; a viewer header doesn't need to.

export type FloatingMenuPosition = { right: number; top?: number; bottom?: number; maxHeight: number };

// Room the floating menu wants below its button before it opens upwards instead.
const MENU_MIN_SPACE_PX = 280;
const VIEWPORT_MARGIN_PX = 8;

/**
 * A floating menu lives in a portal, but React still bubbles its events up through the list, the
 * modal and any sheet it sits in. Stop them on the menu so a tap there can't start a sheet drag or
 * count as a tap on the backdrop (or on the card underneath).
 */
export const stopMenuEventPropagation = (event: React.SyntheticEvent): void => event.stopPropagation();

export function useFloatingMenu(options: { open: boolean; close: () => void; floating: boolean }): {
	wrapRef: React.RefObject<HTMLDivElement | null>;
	buttonRef: React.RefObject<HTMLButtonElement | null>;
	menuRef: React.RefObject<HTMLDivElement | null>;
	/** Null until placed, and always null when not floating. */
	position: FloatingMenuPosition | null;
} {
	const { open, close, floating } = options;
	const [position, setPosition] = React.useState<FloatingMenuPosition | null>(null);
	const wrapRef = React.useRef<HTMLDivElement | null>(null);
	const buttonRef = React.useRef<HTMLButtonElement | null>(null);
	const menuRef = React.useRef<HTMLDivElement | null>(null);
	const closeRef = React.useRef(close);
	closeRef.current = close;

	const placeMenu = React.useCallback((): void => {
		const button = buttonRef.current;
		if (!button || typeof window === 'undefined') return;
		const rect = button.getBoundingClientRect();
		const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
		const spaceBelow = viewportHeight - rect.bottom - VIEWPORT_MARGIN_PX;
		const spaceAbove = rect.top - VIEWPORT_MARGIN_PX;
		const right = Math.max(VIEWPORT_MARGIN_PX, window.innerWidth - rect.right);
		if (spaceBelow >= MENU_MIN_SPACE_PX || spaceBelow >= spaceAbove) {
			setPosition({ right, top: rect.bottom + 6, maxHeight: Math.max(120, spaceBelow - 6) });
		} else {
			setPosition({ right, bottom: viewportHeight - rect.top + 6, maxHeight: Math.max(120, spaceAbove - 6) });
		}
	}, []);

	React.useLayoutEffect(() => {
		if (open && floating) placeMenu();
		else setPosition(null);
	}, [floating, open, placeMenu]);

	// Lined up with its button's right edge, a menu from a card in a phone's left column hangs off
	// the left of the screen (the button is ~190px from the edge, the menu ~230px wide). Once it's
	// drawn and before anything is painted, slide it back in. Measured rather than guessed, since
	// the width depends on the items and the language.
	React.useLayoutEffect(() => {
		if (!open || !floating || !position || typeof window === 'undefined') return;
		const menu = menuRef.current;
		if (!menu) return;
		const box = menu.getBoundingClientRect();
		if (box.left >= VIEWPORT_MARGIN_PX) return;
		const right = Math.max(VIEWPORT_MARGIN_PX, window.innerWidth - VIEWPORT_MARGIN_PX - box.width);
		if (Math.abs(right - position.right) < 1) return;
		setPosition({ ...position, right });
	}, [floating, open, position]);

	// Closes on a press anywhere else. Escape closes the menu before the viewer or modal behind it.
	React.useEffect(() => {
		if (!open) return undefined;
		const inside = (target: EventTarget | null): boolean => target instanceof Node
			&& Boolean(wrapRef.current?.contains(target) || menuRef.current?.contains(target));
		const onPointerDown = (event: PointerEvent): void => {
			if (!inside(event.target)) closeRef.current();
		};
		const onKeyDown = (event: KeyboardEvent): void => {
			if (event.key !== 'Escape') return;
			event.preventDefault();
			event.stopPropagation();
			closeRef.current();
		};
		// A floating menu is pinned where its button was; if the list scrolls away under it, close it
		// rather than leave it hanging over the wrong card.
		const onScroll = (event: Event): void => {
			if (floating && !inside(event.target)) closeRef.current();
		};
		const onResize = (): void => {
			if (floating) placeMenu();
		};
		document.addEventListener('pointerdown', onPointerDown, true);
		document.addEventListener('keydown', onKeyDown, true);
		document.addEventListener('scroll', onScroll, true);
		window.addEventListener('resize', onResize);
		return () => {
			document.removeEventListener('pointerdown', onPointerDown, true);
			document.removeEventListener('keydown', onKeyDown, true);
			document.removeEventListener('scroll', onScroll, true);
			window.removeEventListener('resize', onResize);
		};
	}, [floating, open, placeMenu]);

	return { wrapRef, buttonRef, menuRef, position };
}

/** The inline style that pins a floating menu where useFloatingMenu placed it. */
export function floatingMenuStyle(position: FloatingMenuPosition | null): React.CSSProperties | undefined {
	return position ? { right: position.right, top: position.top, bottom: position.bottom, maxHeight: position.maxHeight } : undefined;
}
