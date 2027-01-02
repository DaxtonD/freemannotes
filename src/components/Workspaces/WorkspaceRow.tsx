// One workspace in the Workspaces window (WorkspaceSwitcherModal.tsx).
//
// The whole card opens the workspace. Everything else (rename, export, delete) is under the card's
// own More, which opens a strip of buttons inside the card, right under the finger that tapped it:
// nothing pops up somewhere else, and nothing moves that you weren't touching. Renaming edits the
// name in place. An export's progress shows on the card itself, since the strip can be closed.

import React from 'react';
import { useConnectionStatus } from '../../core/useConnectionStatus';
import { useWorkspaceExport } from './useWorkspaceExport';
import styles from './WorkspaceSwitcherModal.module.css';
import { WorkspaceEncryptionIcon } from './WorkspaceEncryptionIcon';

type Props = {
	workspaceId: string;
	displayName: string;
	/** "Open now · Owner", "Editor, owned by Kathy", "Notes others shared with you"... */
	subText: string;
	/** Encrypted or not, for the icon; null for Shared With Me, which is neither. */
	encrypted: boolean | null;
	isActive: boolean;
	menuOpen: boolean;
	canRename: boolean;
	canDelete: boolean;
	/** A change is being sent: rename, delete and export wait. */
	busy: boolean;
	/** The list is still being refreshed: changes wait for it, opening doesn't. */
	refreshing: boolean;
	isRenaming: boolean;
	renameValue: string;
	t: (key: string) => string;
	onOpen: () => void;
	onToggleMenu: () => void;
	onStartRename: () => void;
	onRenameChange: (value: string) => void;
	onRenameSave: () => void;
	onRenameCancel: () => void;
	onDelete: () => void;
};

export function WorkspaceRow(props: Props): React.JSX.Element {
	const { t } = props;
	const exportState = useWorkspaceExport(props.workspaceId, props.displayName, t);
	const stripId = `workspace-more-${props.workspaceId}`;
	const changesWait = props.busy || props.refreshing;
	// The server puts an export together, so with no way to reach it Export stays where it is, greyed,
	// with a line saying why. "Definitely offline" is the browser saying so OR the app's own
	// connection being down: a phone in airplane mode can still tell the browser it's online.
	// Still connecting counts as maybe: the export then waits or says it failed, as it always has.
	const connection = useConnectionStatus();
	const exportNeedsConnection = !exportState.runningHere
		&& ((typeof navigator !== 'undefined' && navigator.onLine === false) || connection.state === 'offline');

	return (
		<li className={`${styles.card}${props.isActive ? ` ${styles.cardActive}` : ''}`}>
			<div className={styles.cardMain}>
				{props.isRenaming ? (
					<form
						className={styles.renameForm}
						onSubmit={(event) => {
							event.preventDefault();
							props.onRenameSave();
						}}
					>
						<input
							className={styles.renameInput}
							value={props.renameValue}
							onChange={(event) => props.onRenameChange(event.target.value)}
							disabled={props.busy}
							autoFocus
							aria-label={t('workspace.rename')}
							placeholder={t('workspace.renamePlaceholder')}
						/>
						<div className={styles.renameButtons}>
							<button type="submit" className={styles.actionButton} disabled={changesWait}>
								{t('workspace.saveName')}
							</button>
							<button type="button" className={styles.actionButton} onClick={props.onRenameCancel} disabled={props.busy}>
								{t('common.cancel')}
							</button>
						</div>
					</form>
				) : (
					<>
						<button type="button" className={styles.openButton} onClick={props.onOpen} disabled={props.busy}>
							{/* The line under the name already says "Encrypted" in words, so the icon needs no label. */}
							<WorkspaceEncryptionIcon encrypted={props.encrypted} size={22} />
							<span className={styles.cardText}>
								<span className={styles.cardName}>{props.displayName}</span>
								<span className={`${styles.cardSub}${props.isActive ? ` ${styles.cardSubActive}` : ''}`}>{props.subText}</span>
							</span>
						</button>
						<button
							type="button"
							className={`${styles.moreButton}${props.menuOpen ? ` ${styles.moreButtonOpen}` : ''}`}
							aria-expanded={props.menuOpen}
							aria-controls={stripId}
							aria-label={t('workspace.moreAria').replace('{name}', props.displayName)}
							onClick={props.onToggleMenu}
						>
							{t('workspace.more')}
						</button>
					</>
				)}
			</div>

			{exportState.status ? (
				<p className={styles.exportStatus} role="status">
					{exportState.status}
				</p>
			) : null}

			{props.menuOpen && !props.isRenaming ? (
				<div id={stripId} className={styles.actionStrip}>
					{props.canRename ? (
						<button type="button" className={styles.actionButton} onClick={props.onStartRename} disabled={changesWait}>
							{t('workspace.rename')}
						</button>
					) : null}
					{exportState.runningHere ? (
						<button type="button" className={styles.actionButton} onClick={exportState.stop}>
							{t('importExport.exportStop')}
						</button>
					) : (
						<button
							type="button"
							className={styles.actionButton}
							onClick={exportState.start}
							disabled={props.busy || exportState.runningElsewhere || exportNeedsConnection}
						>
							{t('importExport.exportWorkspace')}
						</button>
					)}
					{props.canDelete ? (
						<button type="button" className={`${styles.actionButton} ${styles.dangerButton}`} onClick={props.onDelete} disabled={changesWait}>
							{t('workspace.delete')}
						</button>
					) : null}
				</div>
			) : null}
			{props.menuOpen && !props.isRenaming && exportNeedsConnection ? (
				<p className={styles.exportStatus}>{t('importExport.exportNeedsConnection')}</p>
			) : null}
		</li>
	);
}
