import React from 'react';
import type { NoteDocumentRecord } from '../../core/noteDocumentApi';
import { getCachedNoteDocuments, getNoteDocumentsChangedEventName } from '../../core/noteDocumentStore';

/**
 * The document a viewer was opened on, with its NAME kept current, and nothing else.
 *
 * A viewer is handed a copy of the document when it opens, and nothing updated that copy. Rename
 * the document while someone has it open (on another device, or another person on a shared note)
 * and their viewer went on calling it by the old name, and downloaded it under the old name, until
 * they closed and reopened it.
 *
 * Only the name is taken from the current list. Swapping in the whole current record would also
 * swap in a newer VERSION if someone had uploaded one meanwhile, and change the PDF under a person
 * who is part-way through marking up the one they opened. The file, the version and the markup
 * room (keyed by version id) all stay exactly as they were.
 *
 * Re-read whenever this note's documents change: a rename on this device, the server confirming
 * one, or someone else's rename (App fetches the list before announcing that, so it's here by
 * then). An older version opened from the history keeps its own file name.
 */
export function useLiveDocumentName(document: NoteDocumentRecord): NoteDocumentRecord {
	const [listVersion, setListVersion] = React.useState(0);
	const docId = document.docId;

	React.useEffect(() => {
		if (!docId || typeof window === 'undefined') return undefined;
		const eventName = getNoteDocumentsChangedEventName();
		const onChanged = (event: Event): void => {
			const changedDocId = (event as CustomEvent<{ docId?: string }>).detail?.docId;
			if (!changedDocId || changedDocId === docId) setListVersion((value) => value + 1);
		};
		window.addEventListener(eventName, onChanged as EventListener);
		return () => window.removeEventListener(eventName, onChanged as EventListener);
	}, [docId]);

	return React.useMemo(() => {
		if (document.isOlderVersion) return document;
		const current = getCachedNoteDocuments(document.docId).find((entry) => entry.id === document.id);
		if (!current) return document;
		const displayName = current.displayName ?? null;
		if (current.fileName === document.fileName && displayName === (document.displayName ?? null)) return document;
		return { ...document, fileName: current.fileName, displayName };
		// listVersion is the "the list changed, read it again" signal.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [document, listVersion]);
}
