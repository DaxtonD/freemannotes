import React from 'react';

// Simple or Advanced, per drawing, on this device (drawings-on-markup-plan.md: "each drawing remembers
// its mode on this device; new drawings start Simple"). Only Advanced is written down, as a list of
// note ids, most recent first: Simple is what anything not on the list is. The mode only changes
// which tools are offered, never what's drawn, so losing this list costs nothing but a tap.

export type DrawingMode = 'simple' | 'advanced';

const STORAGE_KEY = 'freemannotes.drawingAdvanced.v1';
/** Plenty for anyone's working set; the oldest fall off rather than the list growing forever. */
const MAX_REMEMBERED = 300;

function readAdvancedIds(): string[] {
	try {
		const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || '[]');
		return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
	} catch {
		return [];
	}
}

export function readDrawingMode(noteId: string): DrawingMode {
	return readAdvancedIds().includes(noteId) ? 'advanced' : 'simple';
}

export function saveDrawingMode(noteId: string, mode: DrawingMode): void {
	const others = readAdvancedIds().filter((id) => id !== noteId);
	const next = mode === 'advanced' ? [noteId, ...others].slice(0, MAX_REMEMBERED) : others;
	try {
		window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
	} catch {
		// Storage blocked: the mode still holds until the drawing is closed.
	}
}

/** This drawing's mode, and a setter that remembers it. */
export function useDrawingMode(noteId: string): [DrawingMode, (mode: DrawingMode) => void] {
	const [mode, setMode] = React.useState<DrawingMode>(() => readDrawingMode(noteId));
	// The editor stays mounted across notes in some paths; a different note reads its own mode.
	React.useEffect(() => setMode(readDrawingMode(noteId)), [noteId]);
	const update = React.useCallback((next: DrawingMode): void => {
		saveDrawingMode(noteId, next);
		setMode(next);
	}, [noteId]);
	return [mode, update];
}
