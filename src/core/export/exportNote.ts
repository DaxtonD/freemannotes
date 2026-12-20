import type * as Y from 'yjs';
import { saveBlobToDevice } from '../../components/NoteDocuments/saveBlobToDevice';
import type { DocumentManager } from '../DocumentManager';
import { safeFileName } from './fileNames';
import { noteToMarkdown, readNoteKind, readNoteTitle } from './noteFile';

/**
 * Download one note: Markdown for text and checklists, a PDF for a drawing. It comes from this
 * device's own copy, so it works offline.
 */
export async function exportNote(manager: DocumentManager, noteId: string): Promise<void> {
	let doc: Y.Doc;
	try {
		doc = await manager.getDocReady(noteId);
	} catch (err) {
		// getDocReady throws (by name, not exported — see DocumentManager.ts) when the
		// active workspace changes mid-await. The only caller here fires this
		// fire-and-forget with no .catch(), so an unguarded switch-mid-export left an
		// unhandled promise rejection sitting behind whatever else was going on.
		// Exporting a note that just stopped being in the active workspace no longer
		// makes sense anyway — abort silently, same as DocumentManager's own
		// initializeRegistry does for this exact error.
		if (err instanceof Error && err.name === 'WorkspaceChangedError') return;
		throw err;
	}
	const name = safeFileName(readNoteTitle(doc));
	if (readNoteKind(doc) === 'drawing') {
		// Lazy: the PDF writer is only needed when a drawing is actually exported.
		const { buildDrawingPdf } = await import('../../components/NoteDocuments/markup/exportDrawingPdf');
		const bytes = await buildDrawingPdf(doc, `${name}.pdf`);
		saveBlobToDevice(new Blob([bytes as BlobPart], { type: 'application/pdf' }), `${name}.pdf`);
		return;
	}
	saveBlobToDevice(new Blob([noteToMarkdown(doc)], { type: 'text/markdown;charset=utf-8' }), `${name}.md`);
}
