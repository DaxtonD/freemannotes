import { saveBlobToDevice } from '../../components/NoteDocuments/saveBlobToDevice';
import type { ExportProgress } from './exportWorkspace';

// The workspace export that's running, kept outside React so closing the window it was started from
// doesn't stop it. One at a time: two at once would only make both slower.

export type ExportJob = {
	workspaceId: string;
	state: 'running' | 'done' | 'failed';
	progress: ExportProgress | null;
	noteCount: number;
	missingCount: number;
};

let job: ExportJob | null = null;
let controller: AbortController | null = null;
const listeners = new Set<() => void>();

function setJob(next: ExportJob | null): void {
	job = next;
	for (const listener of listeners) listener();
}

export function subscribeExportJob(listener: () => void): () => void {
	listeners.add(listener);
	return () => { listeners.delete(listener); };
}

/** The same object until something changes, which is what useSyncExternalStore needs. */
export const getExportJob = (): ExportJob | null => job;

export function stopExport(): void {
	controller?.abort();
	controller = null;
	setJob(null);
}

export async function startWorkspaceExport(args: { workspaceId: string; workspaceName: string; t: (key: string) => string }): Promise<void> {
	if (job?.state === 'running') return;
	const mine = new AbortController();
	controller = mine;
	const base: ExportJob = { workspaceId: args.workspaceId, state: 'running', progress: null, noteCount: 0, missingCount: 0 };
	setJob(base);
	try {
		const { buildWorkspaceExport } = await import('./exportWorkspace');
		const result = await buildWorkspaceExport({
			...args,
			signal: mine.signal,
			onProgress: (progress) => { if (controller === mine) setJob({ ...base, progress }); },
		});
		if (controller !== mine) return;
		saveBlobToDevice(result.blob, result.fileName);
		setJob({ ...base, state: 'done', noteCount: result.noteCount, missingCount: result.missing.length });
	} catch (error) {
		if (controller !== mine) return;
		console.error('[export] workspace export failed', error);
		setJob({ ...base, state: 'failed' });
	}
}
