import React from 'react';
import { useI18n } from './i18n';
import type { DocumentManager } from './DocumentManager';
import { canArchiveNote } from './noteArchive';

type NoteArchivingOptions = {
	manager: Pick<DocumentManager, 'setNoteArchived'>;
	canEditWorkspace: boolean;
	/** Says where the note went. A card that just disappears looks like a deleted one. */
	showMessage: (message: string) => void;
	onArchived: (noteId: string) => void | Promise<void>;
};

/**
 * Archive or unarchive a note, from a card's menu or from inside its editor.
 *
 * It's only ever a flag on the note's own document, so it works offline and syncs like an edit.
 */
export function useNoteArchiving(options: NoteArchivingOptions): (noteId: string, archived: boolean) => Promise<void> {
	const { t } = useI18n();
	// The callback goes down to the grid, so it stays the same one across renders.
	const latestRef = React.useRef({ ...options, t });
	latestRef.current = { ...options, t };

	return React.useCallback(async (noteId: string, archived: boolean): Promise<void> => {
		const { manager, canEditWorkspace } = latestRef.current;
		if (!canEditWorkspace || !canArchiveNote(noteId)) return;
		await manager.setNoteArchived(noteId, archived);
		const { onArchived, showMessage, t: translate } = latestRef.current;
		showMessage(translate(archived ? 'noteMenu.noteArchived' : 'noteMenu.noteUnarchived'));
		if (archived) await onArchived(noteId);
	}, []);
}
