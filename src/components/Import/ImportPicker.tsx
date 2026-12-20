import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faFileImport, faSpinner } from '@fortawesome/free-solid-svg-icons';
import { useI18n } from '../../core/i18n';
import type { ParsedImport } from '../../core/import/ImportTypes';
import { parseImport } from '../../core/import/parseImport';
import { breathe, pickedFromDrop, pickedFromInput, type PickedFile } from '../../core/import/readFiles';
import { useIsCoarsePointer } from '../../core/useIsCoarsePointer';
import styles from './ImportFlow.module.css';

/** The first step: files, a ZIP or a whole folder, picked or dropped. */
export function ImportPicker(props: { onParsed: (parsed: ParsedImport) => void }): React.JSX.Element {
	const { t } = useI18n();
	const { onParsed } = props;
	const filesRef = React.useRef<HTMLInputElement>(null);
	const folderRef = React.useRef<HTMLInputElement>(null);
	const [dragOver, setDragOver] = React.useState(false);
	const [state, setState] = React.useState<'idle' | 'reading' | 'empty' | 'failed'>('idle');
	// Phones have no folder picker. Theirs would open the same list of files under a different name.
	const isPhone = useIsCoarsePointer();

	const read = async (picking: Promise<PickedFile[]>): Promise<void> => {
		setState('reading');
		try {
			const picked = await picking;
			// So the spinner is on screen before the reading starts.
			await breathe();
			const parsed = await parseImport(picked);
			if (parsed.notes.length === 0) { setState('empty'); return; }
			setState('idle');
			onParsed(parsed);
		} catch (error) {
			console.error('[import] could not read the files', error);
			setState('failed');
		}
	};

	const onPicked = (event: React.ChangeEvent<HTMLInputElement>): void => {
		const picked = pickedFromInput(event.target.files ?? []);
		// So picking the same file again counts as a change.
		event.target.value = '';
		if (picked.length > 0) void read(Promise.resolve(picked));
	};

	const busy = state === 'reading';
	const status = { idle: '', reading: 'importExport.parsingNotes', empty: 'importExport.noNotesToImport', failed: 'importExport.readFailed' }[state];
	return (
		<>
			<p className={styles.text}>{t('importExport.importDescription')}</p>
			<div
				className={dragOver ? `${styles.dropZone} ${styles.dropZoneActive}` : styles.dropZone}
				onDragOver={(event) => { event.preventDefault(); setDragOver(true); }}
				onDragLeave={() => setDragOver(false)}
				onDrop={(event) => {
					event.preventDefault();
					setDragOver(false);
					if (!busy) void read(pickedFromDrop(event.dataTransfer));
				}}
			>
				<FontAwesomeIcon className={styles.dropIcon} icon={busy ? faSpinner : faFileImport} spin={busy} />
				<div className={styles.dropButtons}>
					<button type="button" className={styles.mainButton} disabled={busy} onClick={() => filesRef.current?.click()}>{t('importExport.chooseFiles')}</button>
					{isPhone ? null : (
						<button type="button" className={styles.quietButton} disabled={busy} onClick={() => folderRef.current?.click()}>{t('importExport.chooseFolder')}</button>
					)}
				</div>
				{isPhone ? null : <span className={styles.hint}>{t('importExport.orDragDrop')}</span>}
			</div>
			<p className={styles.status} role="status">{status ? t(status) : ''}</p>
			<input ref={filesRef} type="file" hidden multiple onChange={onPicked} data-testid="import-files" />
			<input ref={folderRef} type="file" hidden multiple onChange={onPicked} {...{ webkitdirectory: '' }} data-testid="import-folder" />
		</>
	);
}
