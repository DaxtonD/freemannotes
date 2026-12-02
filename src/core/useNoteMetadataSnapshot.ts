import React from 'react';
import type * as Y from 'yjs';
import { readNoteMetadataState } from '../services/noteService';
import type { SharedNotePlacement } from './noteShareApi';

// A note's collection, labels, reminder and pin as one value that only changes identity when one
// of them really changes, so a component reading it does not re-render on every keystroke.
// Moved out of App.tsx unchanged.

export type NoteMetadataSnapshot = {
	collectionId: string | null;
	labelIds: string[];
	reminderAt: string | null;
	isPinned: boolean;
	lastAccessedAt: string;
};

export const EMPTY_NOTE_METADATA_STATE: NoteMetadataSnapshot = { collectionId: null, labelIds: [], reminderAt: null, isPinned: false, lastAccessedAt: '' };

export function metadataSnapshotsEqual(
	left: NoteMetadataSnapshot,
	right: NoteMetadataSnapshot
): boolean {
	if (left.collectionId !== right.collectionId) return false;
	if (left.reminderAt !== right.reminderAt) return false;
	if (left.isPinned !== right.isPinned) return false;
	if (left.lastAccessedAt !== right.lastAccessedAt) return false;
	if (left.labelIds.length !== right.labelIds.length) return false;
	for (let index = 0; index < left.labelIds.length; index++) {
		if (left.labelIds[index] !== right.labelIds[index]) return false;
	}
	return true;
}

export function useNoteMetadataSnapshot(doc: Y.Doc | null): NoteMetadataSnapshot {
	const snapshotRef = React.useRef(EMPTY_NOTE_METADATA_STATE);
	const subscribe = React.useCallback((onStoreChange: () => void) => {
		if (!doc) return () => undefined;
		const metadata = doc.getMap<any>('metadata');
		const notify = (): void => onStoreChange();
		metadata.observe(notify);
		return () => {
			metadata.unobserve(notify);
		};
	}, [doc]);
	const getSnapshot = React.useCallback(() => {
		if (!doc) {
			snapshotRef.current = EMPTY_NOTE_METADATA_STATE;
			return EMPTY_NOTE_METADATA_STATE;
		}
		const next = readNoteMetadataState(doc);
		if (metadataSnapshotsEqual(snapshotRef.current, next)) {
			return snapshotRef.current;
		}
		snapshotRef.current = next;
		return next;
	}, [doc]);
	return React.useSyncExternalStore(subscribe, getSnapshot, () => EMPTY_NOTE_METADATA_STATE);
}

export function useEffectiveNoteMetadataSnapshot(doc: Y.Doc | null, sharedPlacement: SharedNotePlacement | null): NoteMetadataSnapshot {
	const baseSnapshot = useNoteMetadataSnapshot(doc);
	const placementLabelIdsKey = React.useMemo(
		() => sharedPlacement ? sharedPlacement.labelIds.join('\u0000') : '',
		[sharedPlacement]
	);
	return React.useMemo(() => {
		if (!sharedPlacement) return baseSnapshot;
		return {
			...baseSnapshot,
			collectionId: sharedPlacement.collectionId,
			labelIds: [...sharedPlacement.labelIds],
		};
	}, [baseSnapshot, placementLabelIdsKey, sharedPlacement]);
}
