import * as Y from 'yjs';
import { getNotePreviewLinksFromDoc } from '../noteLinks';
import { writeNoteLink, type ToMarkdownOptions } from '../markdown/toMarkdown';
import {
	fetchExportFile,
	fetchExportManifest,
	fetchExportNotes,
	NOTES_PER_REQUEST,
	type ExportDocument,
	type ExportManifest,
	type ExportManifestNote,
	type ExportNote,
} from './exportApi';
import { linkPath, safeFileName, splitExtension, UniqueNames } from './fileNames';
import { noteBodyToMarkdown, noteToMarkdownFile, readNoteKind, readNoteTitle } from './noteFile';

// ─────────────────────────────────────────────────────────────────────────────
// A whole workspace as a ZIP you can open anywhere.
//
//   My Workspace/
//     Shopping.md
//     House/Garden/Garden plan.md      collections become folders
//     Archive/Old list.md              archived notes, kept apart so they don't bury the rest
//     Floor plan.pdf                   drawings
//     attachments/Garden plan/…        photos, documents, and each drawing's own data
//
// Two rules. Nothing goes missing quietly: if a file can't be fetched the ZIP says which, and so
// does the screen. And no note ever replaces another: the old export wrote two notes called
// "Untitled" to the same file and kept the second.
// ─────────────────────────────────────────────────────────────────────────────

export type ExportProgress = { step: 'notes' | 'files' | 'zip'; done: number; total: number };

export type WorkspaceExport = { blob: Blob; fileName: string; noteCount: number; missing: string[] };

export type WorkspaceExportOptions = {
	workspaceId: string;
	workspaceName: string;
	t: (key: string) => string;
	onProgress?: (progress: ExportProgress) => void;
	signal?: AbortSignal;
};

/** Photos at once. More than this and one slow phone connection just splits itself thinner. */
const FILES_AT_ONCE = 3;

type PlannedNote = {
	entry: ExportManifestNote;
	note: ExportNote;
	doc: Y.Doc;
	/** The file's name without its extension, unique in the whole ZIP, which is what [[links]] go by. */
	name: string;
	/** Folder inside the workspace's, with a trailing slash, or empty. */
	folder: string;
};

type PlannedFile = { path: string; load: () => Promise<Blob | Uint8Array | string>; label: string };

function decodeState(base64: string): Y.Doc {
	const doc = new Y.Doc();
	Y.applyUpdate(doc, Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)));
	return doc;
}

/** collection id → "House/Garden/". */
function collectionFolders(collections: ExportManifest['collections']): Map<string, string> {
	const byId = new Map(collections.map((collection) => [collection.id, collection]));
	const folders = new Map<string, string>();
	for (const collection of collections) {
		const parts: string[] = [];
		const seen = new Set<string>();
		for (let at = byId.get(collection.id); at && !seen.has(at.id); at = at.parentId ? byId.get(at.parentId) : undefined) {
			seen.add(at.id);
			parts.unshift(safeFileName(at.name));
		}
		folders.set(collection.id, `${parts.join('/')}/`);
	}
	return folders;
}

/** A note without a title is called after its first words. Forty files named "Untitled" help nobody. */
function nameFor(doc: Y.Doc, fallback: string): string {
	const title = readNoteTitle(doc);
	if (title) return safeFileName(title, fallback);
	const firstLine = noteBodyToMarkdown(doc)
		.split('\n')
		.map((line) => line
			.replace(/^\s*(#{1,6}|[-*>]|\d+[.)])\s+/, '')
			.replace(/^\[[ x]\]\s*/, '')
			.replace(/<[^>]*>|[*~`\\]|==|\[\[|\]\]/g, '')
			.trim())
		.find((line) => /[\p{L}\p{N}]/u.test(line)) ?? '';
	const words = firstLine.length > 50 ? firstLine.slice(0, 50).replace(/\s+\S*$/, '') : firstLine;
	return safeFileName(words, fallback);
}

async function loadNotes(entries: readonly ExportManifestNote[], options: WorkspaceExportOptions): Promise<Array<{ entry: ExportManifestNote; note: ExportNote; doc: Y.Doc }>> {
	const loaded: Array<{ entry: ExportManifestNote; note: ExportNote; doc: Y.Doc }> = [];
	for (let start = 0; start < entries.length; start += NOTES_PER_REQUEST) {
		const batch = entries.slice(start, start + NOTES_PER_REQUEST);
		const byDocId = new Map(batch.map((entry) => [entry.docId, entry]));
		for (const note of await fetchExportNotes(batch.map((entry) => entry.docId), options.signal)) {
			const entry = byDocId.get(note.docId);
			if (entry) loaded.push({ entry, note, doc: decodeState(note.state) });
		}
		options.onProgress?.({ step: 'notes', done: Math.min(start + batch.length, entries.length), total: entries.length });
	}
	return loaded;
}

/** Drawings attached to a note somebody else shared aren't in our list of notes, so they're asked for separately. */
async function loadAttachedDrawings(loaded: ReadonlyArray<{ entry: ExportManifestNote; doc: Y.Doc }>, options: WorkspaceExportOptions) {
	const known = new Set(loaded.map(({ entry }) => entry.docId));
	const wanted = new Map<string, ExportManifestNote>();
	for (const { entry, doc } of loaded) {
		const workspace = entry.docId.slice(0, entry.docId.indexOf(':'));
		for (const drawingId of doc.getArray<string>('drawingIds').toArray()) {
			const docId = `${workspace}:${drawingId}`;
			if (!known.has(docId)) wanted.set(docId, { noteId: drawingId, docId, pinned: false, reminderAt: null, shared: null });
		}
	}
	return wanted.size > 0 ? loadNotes([...wanted.values()], { ...options, onProgress: undefined }) : [];
}

export async function buildWorkspaceExport(options: WorkspaceExportOptions): Promise<WorkspaceExport> {
	const { t, signal, onProgress } = options;
	const manifest = await fetchExportManifest(options.workspaceId, signal);
	const loaded = await loadNotes(manifest.notes, options);
	const everything = [...loaded, ...await loadAttachedDrawings(loaded, options)];

	const folders = collectionFolders(manifest.collections);
	const labelNames = new Map(manifest.labels.map((label) => [label.id, label.name]));
	const names = new UniqueNames();
	const planned: PlannedNote[] = everything
		// Trash is trash. An empty document has never been a note.
		.filter(({ doc }) => doc.getMap('metadata').size > 0 && doc.getMap('metadata').get('trashed') !== true)
		.map(({ entry, note, doc }) => {
			const meta = doc.getMap<unknown>('metadata');
			const collectionId = entry.shared ? entry.shared.collectionId : meta.get('collectionId');
			return {
				entry,
				note,
				doc,
				name: names.take(nameFor(doc, t('importExport.untitledFile'))),
				folder: `${meta.get('archived') === true ? `${t('importExport.archiveFolder')}/` : ''}${folders.get(String(collectionId ?? '')) ?? ''}`,
			};
		});

	// A link remembers the note it points to by id. Shared notes go by their id in the workspace they came from.
	const byNoteId = new Map<string, PlannedNote>();
	for (const plan of planned) {
		byNoteId.set(plan.entry.noteId, plan);
		byNoteId.set(plan.entry.docId.slice(plan.entry.docId.indexOf(':') + 1), plan);
	}
	const markdown: ToMarkdownOptions = {
		noteLink: ({ id, label }) => writeNoteLink(byNoteId.get(id)?.name ?? label, label),
	};

	const JSZip = (await import('jszip')).default;
	const zip = new JSZip();
	const root = zip.folder(safeFileName(options.workspaceName, 'Workspace')) ?? zip;
	const files: PlannedFile[] = [];

	for (const plan of planned) {
		const { doc, note, name, folder } = plan;
		const meta = doc.getMap<unknown>('metadata');
		const home = `attachments/${name}/`;
		const up = '../'.repeat(folder.split('/').length - 1);
		const inHere = new UniqueNames();
		const footer: string[] = [];
		const attach = (fileName: string, extension: string, label: string, load: PlannedFile['load']): string => {
			const path = `${home}${inHere.take(safeFileName(fileName, 'file'), extension)}`;
			files.push({ path, load, label });
			return linkPath(`${up}${path}`);
		};

		for (const image of note.images) {
			// The photo was recompressed when it was added, so "IMG_1.jpg" may be a .webp by now.
			const [base] = splitExtension(image.fileName || 'photo');
			const [, extension] = splitExtension(image.url);
			footer.push(`![${base.replace(/[[\]\\]/g, ' ').trim()}](${attach(base, extension, `${name}: ${image.fileName || 'photo'}`, () => fetchExportFile(image.url, signal))})`);
		}
		for (const file of note.documents) footer.push(...attachDocument(file, name, attach, options));
		for (const drawingId of doc.getArray<string>('drawingIds').toArray()) {
			const drawing = byNoteId.get(drawingId);
			if (drawing) footer.push(`[${drawing.name.replace(/[[\]\\]/g, ' ')}](${linkPath(`${up}${drawing.folder}${drawing.name}.pdf`)})`);
		}
		const body = noteBodyToMarkdown(doc, markdown);
		for (const link of getNotePreviewLinksFromDoc(doc)) if (!body.includes(link.url)) footer.push(`<${link.url}>`);

		const updated = Number(meta.get('updatedAt')) || Number(meta.get('createdAt')) || 0;
		const date = updated > 0 ? new Date(updated) : undefined;
		if (readNoteKind(doc) === 'drawing') {
			files.push({
				path: `${folder}${name}.pdf`,
				label: name,
				load: async () => (await import('../../components/NoteDocuments/markup/exportDrawingPdf')).buildDrawingPdf(doc, `${name}.pdf`),
			});
			// The PDF is for looking at. This is the drawing itself, still editable when it's brought back.
			attach(name, '.drawing.json', name, async () => drawingData(doc));
			continue;
		}
		const labelIds = plan.entry.shared ? plan.entry.shared.labelIds : (meta.get('labelIds') as unknown[] | undefined) ?? [];
		const noteColor = meta.get('colorToken');
		root.file(`${folder}${name}.md`, noteToMarkdownFile(doc, {
			labels: [...labelIds].map((id) => labelNames.get(String(id)) ?? '').filter(Boolean),
			color: plan.entry.color !== undefined ? plan.entry.color : typeof noteColor === 'string' ? noteColor : null,
			pinned: plan.entry.pinned || (plan.entry.shared === null && meta.get('isPinned') === true),
			reminderAt: plan.entry.reminderAt,
		}, footer, markdown), { date });
	}

	const missing = await addFiles(root, files, options);
	if (missing.length > 0) {
		root.file(`${safeFileName(t('importExport.missingFilesName'))}.txt`, `${t('importExport.missingFilesIntro')}\n\n${missing.join('\n')}\n`);
	}

	const blob = await zip.generateAsync(
		{ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 }, streamFiles: true },
		(state) => onProgress?.({ step: 'zip', done: Math.round(state.percent), total: 100 }),
	);
	return { blob, fileName: `${safeFileName(options.workspaceName, 'Workspace')}.zip`, noteCount: planned.length, missing };
}

function attachDocument(
	file: ExportDocument,
	noteName: string,
	attach: (fileName: string, extension: string, label: string, load: PlannedFile['load']) => string,
	options: WorkspaceExportOptions,
): string[] {
	const { t, signal } = options;
	const [base, extension] = splitExtension(file.fileName);
	const label = `${noteName}: ${file.fileName}`;
	const line = (text: string, path: string): string => `[${text.replace(/[[\]\\]/g, ' ')}](${path})`;
	const lines = [line(file.fileName, attach(base, extension, label, () => fetchExportFile(file.url, signal)))];
	const { markup, pdfUrl } = file;
	if (markup && pdfUrl) {
		const name = `${base} (${t('documents.markupExportFileSuffix')})`;
		lines.push(line(name, attach(name, '.pdf', `${noteName}: ${name}`, async () => {
			const { buildMarkedUpCopy } = await import('../../components/NoteDocuments/markup/buildMarkedUpCopy');
			return buildMarkedUpCopy({ pdf: await fetchExportFile(pdfUrl, signal), markup: decodeState(markup), fileName: file.fileName, t });
		})));
	}
	return lines;
}

/** Everything the drawing is made of, in the app's own shape (markup/drawingPages.ts). */
function drawingData(doc: Y.Doc): string {
	const valuesOf = (name: string): unknown[] => Array.from(doc.getMap(name).values());
	return JSON.stringify({
		type: 'freemannotes-drawing',
		version: 1,
		title: readNoteTitle(doc),
		backgroundColor: doc.getMap('metadata').get('drawingBackgroundColor') ?? null,
		pages: valuesOf('blankPages'),
		pageNames: doc.getMap('pageNames').toJSON(),
		layers: valuesOf('layers'),
		bookmarks: valuesOf('bookmarks'),
		markups: valuesOf('markups'),
	}, null, 2);
}

/** Fetch or build every file, a few at a time. Returns the ones that couldn't be. */
async function addFiles(
	root: { file: (path: string, data: Blob | Uint8Array | string, options?: { compression?: 'STORE' | 'DEFLATE' }) => unknown },
	files: readonly PlannedFile[],
	options: WorkspaceExportOptions,
): Promise<string[]> {
	const missing: string[] = [];
	let next = 0;
	let done = 0;
	const work = async (): Promise<void> => {
		while (next < files.length) {
			const file = files[next];
			next += 1;
			try {
				// Photos and PDFs are compressed already. Doing it again costs time and saves nothing.
				root.file(file.path, await file.load(), { compression: file.path.endsWith('.json') ? 'DEFLATE' : 'STORE' });
			} catch (error) {
				if (options.signal?.aborted) throw error;
				console.warn('[export] left out', file.path, error);
				missing.push(file.label);
			}
			done += 1;
			options.onProgress?.({ step: 'files', done, total: files.length });
		}
	};
	await Promise.all(Array.from({ length: Math.min(FILES_AT_ONCE, files.length) }, work));
	return missing.sort((left, right) => left.localeCompare(right));
}
