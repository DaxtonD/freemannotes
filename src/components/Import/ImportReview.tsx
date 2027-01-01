import React from 'react';
import { countText } from '../../core/countText';
import { useI18n } from '../../core/i18n';
import type { ParsedImport } from '../../core/import/ImportTypes';
import type { ImportTarget } from '../../core/import/runImport';
import { workspaceMayHaveNotes } from '../../core/noteOrderSnapshot';
import { getWorkspaceDisplayName, labelWorkspaceChoices } from '../../core/workspaceDisplay';
import { canEditWorkspaceContent } from '../../core/workspaceRoles';
import type { WorkspaceListItem } from '../Workspaces/WorkspaceSwitcherModal';
import { ImportLeftoversList } from './ImportLeftoversList';
import { platformLabel } from './platformLabel';
import styles from './ImportFlow.module.css';

const NEW = 'new';

/** What was found and where it should go. Nothing has been saved yet. */
export function ImportReview(props: {
	parsed: ParsedImport;
	workspaces: readonly WorkspaceListItem[];
	onCancel: () => void;
	onImport: (target: ImportTarget) => void;
}): React.JSX.Element {
	const { t } = useI18n();
	const { parsed } = props;
	const [name, setName] = React.useState(parsed.suggestedName);
	const [where, setWhere] = React.useState(NEW);
	const [tagSource, setTagSource] = React.useState(true);
	const [sourceLabel, setSourceLabel] = React.useState(() => t('importExport.sourceLabelDefault').replace('{app}', platformLabel(parsed.platform, t)));
	// Only worth asking when these notes will be mixed in with others. Into a new or empty workspace,
	// every note came from the import, so the label would tell you nothing.
	const offerSourceLabel = where !== NEW && workspaceMayHaveNotes(where);

	const facts = React.useMemo(() => {
		const { notes } = parsed;
		const files = notes.flatMap((note) => note.files);
		const folders = notes.flatMap((note) => note.collectionPath.map((_, depth) => JSON.stringify(note.collectionPath.slice(0, depth + 1))));
		const counts: Array<[string, number]> = [
			['importExport.statNote', notes.filter((note) => note.type === 'text').length],
			['importExport.statChecklist', notes.filter((note) => note.type === 'checklist').length],
			['importExport.statImage', files.filter((file) => file.kind === 'image').length],
			['importExport.statFile', files.filter((file) => file.kind === 'document').length],
			['importExport.statLabel', new Set(notes.flatMap((note) => note.labels.map((label) => label.toLocaleLowerCase()))).size],
			['importExport.statCollection', new Set(folders).size],
			['importExport.statPinned', notes.filter((note) => note.pinned).length],
			['importExport.statArchived', notes.filter((note) => note.archived).length],
		];
		return counts.filter(([, count]) => count > 0);
	}, [parsed]);

	// "Shared With Me" holds other people's notes. Yours don't go in there. Nor into an encrypted
	// workspace yet: importing writes notes through the server, which can't write encrypted ones
	// (encrypted-workspaces-plan.md, decision 8; the server refuses it too).
	const choices = props.workspaces.filter(
		(workspace) => canEditWorkspaceContent(workspace.role) && workspace.systemKind !== 'SHARED_WITH_ME' && !workspace.encrypted,
	);
	// Your "Family" and someone else's both offered: the other one says whose it is.
	const labels = labelWorkspaceChoices(props.workspaces.map((workspace) => ({ ...workspace, mine: workspace.role === 'OWNER' })), t);
	const canImport = where !== NEW || name.trim().length > 0;

	return (
		<>
			<div className={styles.header}>
				<h3 className={styles.title}>{t('importExport.verifyTitle')}</h3>
			</div>
			<div className={styles.body}>
				<p className={styles.text}>{t('importExport.foundIn').replace('{app}', platformLabel(parsed.platform, t))}</p>
				<ul className={styles.facts}>
					{facts.map(([key, count]) => <li key={key} className={styles.fact}>{countText(t, key, count)}</li>)}
				</ul>
				<label className={styles.field}>
					<span className={styles.fieldLabel}>{t('importExport.importInto')}</span>
					<select className={styles.input} value={where} onChange={(event) => setWhere(event.target.value)}>
						<option value={NEW}>{t('importExport.newWorkspace')}</option>
						{choices.map((workspace) => <option key={workspace.id} value={workspace.id}>{labels.get(workspace.id) ?? getWorkspaceDisplayName(workspace, t)}</option>)}
					</select>
				</label>
				{where === NEW ? (
					<label className={styles.field}>
						<span className={styles.fieldLabel}>{t('importExport.newWorkspaceName')}</span>
						<input className={styles.input} value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
					</label>
				) : null}
				{offerSourceLabel ? (
					<div className={styles.field}>
						<label className={styles.checkRow}>
							<input type="checkbox" checked={tagSource} onChange={(event) => setTagSource(event.target.checked)} />
							<span className={styles.fieldLabel}>{t('importExport.sourceLabelToggle')}</span>
						</label>
						<input
							className={styles.input}
							value={sourceLabel}
							maxLength={60}
							disabled={!tagSource}
							aria-label={t('importExport.sourceLabelToggle')}
							onChange={(event) => setSourceLabel(event.target.value)}
						/>
						<p className={styles.hint}>{t('importExport.sourceLabelHint')}</p>
					</div>
				) : null}
				<ImportLeftoversList leftovers={parsed.leftovers} />
			</div>
			<div className={styles.footer}>
				<button type="button" className={styles.quietButton} onClick={props.onCancel}>{t('common.cancel')}</button>
				<button
					type="button"
					className={styles.mainButton}
					disabled={!canImport}
					onClick={() => props.onImport(where === NEW
						? { kind: 'new', name: name.trim() }
						: { kind: 'existing', workspaceId: where, sourceLabel: offerSourceLabel && tagSource ? sourceLabel.trim() : undefined })}
				>
					{countText(t, 'importExport.importAction', parsed.notes.length)}
				</button>
			</div>
		</>
	);
}
