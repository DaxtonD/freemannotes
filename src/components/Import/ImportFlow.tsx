import React from 'react';
import { useI18n } from '../../core/i18n';
import { dismissImportJob, getImportJob, startImport, subscribeImportJob } from '../../core/import/importJob';
import type { ParsedImport } from '../../core/import/ImportTypes';
import type { ImportTarget } from '../../core/import/runImport';
import { useBodyScrollLock } from '../../core/useBodyScrollLock';
import type { WorkspaceListItem } from '../Workspaces/WorkspaceSwitcherModal';
import { ImportHistory } from './ImportHistory';
import { ImportPicker } from './ImportPicker';
import { ImportProgressView } from './ImportProgressView';
import { ImportReview } from './ImportReview';
import styles from './ImportFlow.module.css';

// Bringing notes in from another app: pick the files, see what was found, choose where it goes, watch
// it happen. Each step is its own component; this one only decides which is showing.

export type ImportFlowProps = {
	workspaces: readonly WorkspaceListItem[];
	userId: string;
	deviceId: string;
	onClose: () => void;
	/** Notes have arrived, so the list of workspaces may have changed. */
	onImported: () => void;
	/** It finished after this window was closed, so somebody should be told. */
	onFinishedUnseen: (noteCount: number) => void;
	onOpenWorkspace: (workspaceId: string) => void;
};

export function ImportFlow(props: ImportFlowProps): React.JSX.Element {
	const { t } = useI18n();
	const { userId, deviceId, onImported, onFinishedUnseen, onOpenWorkspace, onClose } = props;
	const [parsed, setParsed] = React.useState<ParsedImport | null>(null);
	const job = React.useSyncExternalStore(subscribeImportJob, getImportJob);
	const openRef = React.useRef(true);
	useBodyScrollLock(true);
	React.useEffect(() => {
		openRef.current = true;
		return () => { openRef.current = false; };
	}, []);

	const close = (): void => {
		dismissImportJob();
		onClose();
	};

	const start = (target: ImportTarget): void => {
		if (!parsed) return;
		void startImport({ parsed, target, userId, deviceId }).then((result) => {
			if (!result) return;
			onImported();
			if (!openRef.current) onFinishedUnseen(result.saved);
		});
		setParsed(null);
	};

	return (
		<div className={styles.overlay} role="presentation">
			<div className={styles.modal} role="dialog" aria-modal="true" aria-label={t('importExport.importSectionTitle')}>
				{job ? (
					<ImportProgressView job={job} onClose={close} onOpenWorkspace={(workspaceId) => { close(); onOpenWorkspace(workspaceId); }} />
				) : parsed ? (
					<ImportReview parsed={parsed} workspaces={props.workspaces} onCancel={() => setParsed(null)} onImport={start} />
				) : (
					<>
						<div className={styles.header}>
							<h3 className={styles.title}>{t('importExport.importSectionTitle')}</h3>
							<button type="button" className={styles.quietButton} onClick={close}>{t('common.close')}</button>
						</div>
						<div className={styles.body}>
							<ImportPicker onParsed={setParsed} />
							<ImportHistory onUndone={onImported} />
						</div>
					</>
				)}
			</div>
		</div>
	);
}
