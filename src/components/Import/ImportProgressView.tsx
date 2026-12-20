import React from 'react';
import { countText } from '../../core/countText';
import { useI18n } from '../../core/i18n';
import { undoFinishedImport, type ImportJob } from '../../core/import/importJob';
import { NamedFiles } from './ImportLeftoversList';
import styles from './ImportFlow.module.css';

const TITLES: Record<ImportJob['state'], string> = {
	running: 'importExport.importingProgress',
	undoing: 'importExport.undoing',
	done: 'importExport.importNotificationTitle',
	undone: 'importExport.undoneTitle',
	failed: 'importExport.importFailed',
};

/** While it runs, and how it went. */
export function ImportProgressView(props: { job: ImportJob; onClose: () => void; onOpenWorkspace: (workspaceId: string) => void }): React.JSX.Element {
	const { t } = useI18n();
	const { job, onClose } = props;
	const [confirming, setConfirming] = React.useState(false);
	const { state, progress } = job;
	const busy = state === 'running' || state === 'undoing';
	const result = state === 'done' ? job.result : null;

	return (
		<>
			<div className={styles.header}>
				<h3 className={styles.title}>{t(TITLES[state])}</h3>
				{busy ? <button type="button" className={styles.quietButton} onClick={onClose}>{t('common.close')}</button> : null}
			</div>
			<div className={styles.body} role="status">
				{busy ? (
					<>
						<progress className={styles.bar} max={Math.max(1, progress.total)} value={progress.done} />
						<p className={styles.text}>{t('importExport.progressCount').replace('{done}', progress.done.toLocaleString()).replace('{total}', progress.total.toLocaleString())}</p>
						<p className={styles.hint}>{t('importExport.keepTabOpen')}</p>
					</>
				) : null}
				{state === 'failed' ? <p className={styles.text}>{t('importExport.failedHint')}</p> : null}
				{state === 'undone' ? <p className={styles.text}>{t('importExport.undoneHint')}</p> : null}
				{result ? (
					<>
						<p className={styles.text}>{countText(t, 'importExport.importSuccess', result.saved)}</p>
						{result.alreadyHere > 0 ? <p className={styles.text}>{countText(t, 'importExport.alreadyHere', result.alreadyHere)}</p> : null}
						{result.filesQueued > 0 ? <p className={styles.text}>{countText(t, 'importExport.filesUploading', result.filesQueued)}</p> : null}
						{result.failed.length > 0 ? (
							<NamedFiles text={countText(t, 'importExport.notesFailed', result.failed.length)} names={result.failed.map((name) => name || t('importExport.untitledFile'))} />
						) : null}
						{result.filesLeftOut.length > 0 ? <NamedFiles text={countText(t, 'importExport.filesLeftOut', result.filesLeftOut.length)} names={result.filesLeftOut} /> : null}
						{confirming ? <p className={styles.text}>{countText(t, 'importExport.undoConfirm', result.saved)}</p> : null}
					</>
				) : null}
			</div>
			{busy ? null : (
				<div className={styles.footer}>
					{result && confirming ? (
						<>
							<button type="button" className={styles.quietButton} onClick={() => setConfirming(false)}>{t('common.cancel')}</button>
							<button type="button" className={styles.dangerButton} onClick={() => { setConfirming(false); void undoFinishedImport(); }}>{t('importExport.undoAction')}</button>
						</>
					) : (
						<>
							{result && result.saved > 0 ? <button type="button" className={styles.quietButton} onClick={() => setConfirming(true)}>{t('importExport.undo')}</button> : null}
							<button type="button" className={styles.quietButton} onClick={onClose}>{t('common.close')}</button>
							{result ? <button type="button" className={styles.mainButton} onClick={() => props.onOpenWorkspace(result.workspaceId)}>{t('importExport.openWorkspace')}</button> : null}
						</>
					)}
				</div>
			)}
		</>
	);
}
