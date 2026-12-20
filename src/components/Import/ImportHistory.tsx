import React from 'react';
import { countText } from '../../core/countText';
import { useI18n } from '../../core/i18n';
import { fetchImports, undoImport, type ImportRecord } from '../../core/import/importApi';
import { platformLabel } from './platformLabel';
import styles from './ImportFlow.module.css';

/** Earlier imports, each with an Undo, because it's often the next day that you notice. */
export function ImportHistory(props: { onUndone: () => void }): React.JSX.Element | null {
	const { t, locale } = useI18n();
	const [imports, setImports] = React.useState<readonly ImportRecord[]>([]);
	const [confirmingId, setConfirmingId] = React.useState<string | null>(null);
	const [busyId, setBusyId] = React.useState<string | null>(null);
	const [failedId, setFailedId] = React.useState<string | null>(null);

	const load = React.useCallback(async (signal?: AbortSignal): Promise<void> => {
		// Nice to have. Offline, the list just isn't there.
		const list = await fetchImports(signal).catch(() => null);
		if (list && !signal?.aborted) setImports(list);
	}, []);
	React.useEffect(() => {
		const controller = new AbortController();
		void load(controller.signal);
		return () => controller.abort();
	}, [load]);

	const undo = async (record: ImportRecord): Promise<void> => {
		setConfirmingId(null);
		setFailedId(null);
		setBusyId(record.id);
		try {
			await undoImport(record.id);
			props.onUndone();
		} catch (error) {
			console.error('[import] could not undo', error);
			setFailedId(record.id);
		}
		await load();
		setBusyId(null);
	};

	if (imports.length === 0) return null;
	return (
		<section className={styles.history}>
			<p className={styles.fieldLabel}>{t('importExport.historyTitle')}</p>
			<ul className={styles.historyList}>
				{imports.map((record) => (
					<li key={record.id} className={styles.historyRow}>
						<div className={styles.historyText}>
							<span>{platformLabel(record.source, t)} → {record.workspaceName}</span>
							<span className={styles.hint}>
								{new Date(record.createdAt).toLocaleDateString(locale)} · {record.undoneAt ? t('importExport.historyUndone') : countText(t, 'importExport.noteCount', record.noteCount)}
							</span>
							{confirmingId === record.id ? <span className={styles.text}>{countText(t, 'importExport.undoConfirm', record.noteCount)}</span> : null}
							{failedId === record.id ? <span className={styles.text}>{t('importExport.undoFailed')}</span> : null}
						</div>
						{record.undoneAt ? null : confirmingId === record.id ? (
							<>
								<button type="button" className={styles.quietButton} onClick={() => setConfirmingId(null)}>{t('common.cancel')}</button>
								<button type="button" className={styles.dangerButton} onClick={() => void undo(record)}>{t('importExport.undoAction')}</button>
							</>
						) : (
							<button type="button" className={styles.quietButton} disabled={busyId !== null} onClick={() => setConfirmingId(record.id)}>
								{busyId === record.id ? t('importExport.undoing') : t('importExport.undo')}
							</button>
						)}
					</li>
				))}
			</ul>
		</section>
	);
}
