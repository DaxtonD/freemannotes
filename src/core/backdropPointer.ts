import type React from 'react';

// Closing a modal by tapping its backdrop, without the tap's delayed compatibility click landing
// on whatever was underneath. Moved out of App.tsx unchanged.

export function isCoarsePointerDevice(): boolean {
	if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
	return window.matchMedia('(pointer: coarse)').matches;
}

export function suppressNextDocumentCompatibilityMouseEvents(): void {
	if (typeof window === 'undefined') return;
	let timeoutId = 0;
	const handler = (event: MouseEvent): void => {
		if (event.cancelable) event.preventDefault();
		event.stopPropagation();
	};
	const cleanup = (): void => {
		window.removeEventListener('mousedown', handler, true);
		window.removeEventListener('mouseup', handler, true);
		window.removeEventListener('click', handler, true);
		if (timeoutId) window.clearTimeout(timeoutId);
	};
	window.addEventListener('mousedown', handler, true);
	window.addEventListener('mouseup', handler, true);
	window.addEventListener('click', handler, true);
	timeoutId = window.setTimeout(() => cleanup(), 500);
}

export function closeBackdropFromPointerEvent(
	event: React.PointerEvent<HTMLButtonElement>,
	onClose: () => void
): void {
	if (event.pointerType !== 'touch' && !isCoarsePointerDevice()) return;
	if (event.cancelable) event.preventDefault();
	event.stopPropagation();
	suppressNextDocumentCompatibilityMouseEvents();
	onClose();
}
