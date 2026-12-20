import { undoImport } from './importApi';
import { importServices } from './importServices';
import { runImport, type ImportOptions, type ImportProgress, type ImportResult } from './runImport';

// The import that's running, kept outside React so closing the window doesn't stop it. The files only
// exist in this tab, though: close the tab and the rest has to wait until they're picked again.

export type ImportJob = {
	state: 'running' | 'done' | 'failed' | 'undoing' | 'undone';
	total: number;
	progress: ImportProgress;
	result: ImportResult | null;
	/** The notes it's bringing in, so the grid can show them all at once instead of a batch at a time. */
	noteIds: ReadonlySet<string>;
};

let job: ImportJob | null = null;
const listeners = new Set<() => void>();

function setJob(next: ImportJob | null): void {
	job = next;
	for (const listener of listeners) listener();
}

export function subscribeImportJob(listener: () => void): () => void {
	listeners.add(listener);
	return () => { listeners.delete(listener); };
}

/** The same object until something changes, which is what useSyncExternalStore needs. */
export const getImportJob = (): ImportJob | null => job;

/** Done looking at the result. An import that's still going can't be dismissed. */
export function dismissImportJob(): void {
	if (job && job.state !== 'running' && job.state !== 'undoing') setJob(null);
}

export async function startImport(options: Omit<ImportOptions, 'onProgress' | 'signal'>): Promise<ImportResult | null> {
	if (job?.state === 'running' || job?.state === 'undoing') return null;
	const total = options.parsed.notes.length;
	const running: ImportJob = { state: 'running', total, progress: { done: 0, total }, result: null, noteIds: new Set(options.parsed.notes.map((note) => note.noteId)) };
	setJob(running);
	try {
		const result = await runImport({ ...options, onProgress: (progress) => setJob({ ...running, progress }) }, importServices);
		setJob({ ...running, state: 'done', progress: { done: total, total }, result });
		return result;
	} catch (error) {
		console.error('[import] stopped part way', error);
		setJob({ ...running, state: 'failed', progress: job?.progress ?? running.progress });
		return null;
	}
}

export async function undoFinishedImport(): Promise<void> {
	const result = job?.state === 'done' ? job.result : null;
	if (!job || !result) return;
	const finished = job;
	const { saved } = result;
	setJob({ ...finished, state: 'undoing', progress: { done: 0, total: saved } });
	try {
		await undoImport(result.importId, (remaining) => {
			setJob({ ...finished, state: 'undoing', progress: { done: Math.max(0, saved - remaining), total: saved } });
		});
		setJob({ ...finished, state: 'undone' });
	} catch (error) {
		console.error('[import] undo stopped part way', error);
		// Back to where it was, with its Undo button. Pressing it again does the rest.
		setJob(finished);
	}
}
