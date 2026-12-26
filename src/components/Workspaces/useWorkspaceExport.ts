// One workspace's export, for its row in the Workspaces window.
//
// The export runs in the background (src/core/export/exportJob.ts) and only one runs at a time. The
// button for it lives under the row's More, which closes, so its progress is shown on the row itself:
// "Reading notes 12 of 40" stays in view whatever the menu is doing.

import React from 'react';
import { countText } from '../../core/countText';
import { getExportJob, startWorkspaceExport, stopExport, subscribeExportJob, type ExportJob } from '../../core/export/exportJob';

type Translate = (key: string) => string;

export function describeExportJob(job: ExportJob, t: Translate): string {
	if (job.state === 'failed') return t('importExport.exportFailedRetry');
	if (job.state === 'done') {
		const done = countText(t, 'importExport.exportDone', job.noteCount);
		return job.missingCount === 0 ? done : `${done} ${countText(t, 'importExport.exportMissing', job.missingCount)}`;
	}
	if (!job.progress) return t('importExport.exportingWorkspace');
	const { step, done, total } = job.progress;
	if (step === 'zip') return t('importExport.exportZipping');
	return t(step === 'notes' ? 'importExport.exportReadingNotes' : 'importExport.exportAddingFiles')
		.replace('{done}', done.toLocaleString())
		.replace('{total}', total.toLocaleString());
}

export type WorkspaceExportState = {
	/** This workspace's export is running: offer Stop instead of Export. */
	runningHere: boolean;
	/** Another workspace's export is running: only one at a time. */
	runningElsewhere: boolean;
	/** What to say on the row, while this workspace's export runs or after it finished. */
	status: string | null;
	start: () => void;
	stop: () => void;
};

export function useWorkspaceExport(workspaceId: string, workspaceName: string, t: Translate): WorkspaceExportState {
	const job = React.useSyncExternalStore(subscribeExportJob, getExportJob);
	const mine = job?.workspaceId === workspaceId ? job : null;
	const running = job?.state === 'running';
	return {
		runningHere: Boolean(mine && running),
		runningElsewhere: Boolean(running && !mine),
		status: mine ? describeExportJob(mine, t) : null,
		start: () => void startWorkspaceExport({ workspaceId, workspaceName, t }),
		stop: stopExport,
	};
}
