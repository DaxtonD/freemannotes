import React from 'react';
import { countText } from '../../core/countText';
import { getExportJob, startWorkspaceExport, stopExport, subscribeExportJob, type ExportJob } from '../../core/export/exportJob';
import styles from './WorkspaceExportButton.module.css';

type Translate = (key: string) => string;

function describe(job: ExportJob, t: Translate): string {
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

export function WorkspaceExportButton(props: { workspaceId: string; workspaceName: string; disabled: boolean; t: Translate }): React.JSX.Element {
	const { workspaceId, workspaceName, t } = props;
	const job = React.useSyncExternalStore(subscribeExportJob, getExportJob);
	const mine = job?.workspaceId === workspaceId ? job : null;
	const running = job?.state === 'running';

	return (
		<>
			{mine && running ? (
				<button type="button" onClick={stopExport}>{t('importExport.exportStop')}</button>
			) : (
				<button
					type="button"
					disabled={props.disabled || running}
					onClick={() => void startWorkspaceExport({ workspaceId, workspaceName, t })}
				>
					{t('importExport.exportWorkspace')}
				</button>
			)}
			{mine ? <p className={styles.status} role="status">{describe(mine, t)}</p> : null}
		</>
	);
}
