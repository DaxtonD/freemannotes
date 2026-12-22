import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
	faFileLines,
	faLink,
	faListCheck,
	faMagnifyingGlass,
	faNoteSticky,
	faPenNib,
	faPlus,
	faXmark,
	type IconDefinition,
} from '@fortawesome/free-solid-svg-icons';
import type { DocumentManager } from '../../core/DocumentManager';
import { useI18n } from '../../core/i18n';
import type { SharedNotePlacement } from '../../core/noteShareApi';
import { readShareDestinations } from '../../core/shareDestinations';
import type { ShareDraft } from '../../core/sharedInbox';
import { canShareIntoType } from '../../core/shareIntoNote';
import { useBodyScrollLock } from '../../core/useBodyScrollLock';
import { readWorkspaceRenderSnapshot } from '../../core/workspaceRenderSnapshot';
import type { CollectionRecord } from '../../services/collectionService';
import type { LabelRecord } from '../../services/labelService';
import { targetFromDestination, workspaceTargets, type ShareTarget } from './shareTargets';
import type { ShareRowStatus } from './useShareIntoNote';
import { useShareNoteSearch } from './useShareNoteSearch';
import styles from './ShareDestinationScreen.module.css';

// "Save to": where something shared from another app goes. Layout B from the 2026-12-21 mockups, his
// pick: one full screen, no second step. From the top: what's being shared, a search over every
// workspace, New note, the notes recently shared into, then this workspace's notes in grid order.
//
// Built to hold still (his standing rule, PROJECT_PHILOSOPHY.md). The recent and workspace lists are
// read once, when the screen opens, and never change while it's up. Search results keep their places
// as late ones arrive (stableResults.ts). A note that can't take the share stays where it is, greyed,
// with the reason under its title, instead of vanishing and closing the gap. The search field brings
// the keyboard up only when tapped: most shares go to New note or a recent note, and a keyboard
// that pops up unasked covers both.

/** How many recent destinations are offered. */
const RECENT_SHOWN = 3;

type Props = {
	draft: ShareDraft;
	status: ShareRowStatus | null;
	manager: DocumentManager;
	authUserId: string | null;
	workspaceId: string;
	workspaceName: string;
	workspaceCanEdit: boolean;
	workspaceNameById: ReadonlyMap<string, string>;
	sharedPlacements: readonly SharedNotePlacement[];
	collections: readonly CollectionRecord[];
	labels: readonly LabelRecord[];
	offlineMode: boolean;
	onClose: () => void;
	onNewNote: () => void;
	onPick: (target: ShareTarget) => void;
};

const TYPE_ICON: Record<ShareTarget['type'], IconDefinition> = {
	text: faNoteSticky,
	checklist: faListCheck,
	drawing: faPenNib,
};

function formatBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
	if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const lineCount = (body: string): number => body.split(/\r?\n/).filter((line) => line.trim().length > 0).length;
const firstLine = (body: string): string => body.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? '';
const plural = (t: (key: string) => string, one: string, many: string, count: number): string =>
	(count === 1 ? t(one) : t(many)).replace('{count}', String(count));

/** The one-line summary of what's being shared, and the line under it. */
function describeShare(draft: ShareDraft, t: (key: string) => string): { what: string; detail: string; icon: IconDefinition } {
	const parts: string[] = [];
	const body = draft.body.trim();
	if (body) parts.push(plural(t, 'shareTo.textOneLine', 'shareTo.textLines', lineCount(body)));
	if (draft.images.length > 0) parts.push(plural(t, 'shareTo.onePhoto', 'shareTo.photos', draft.images.length));
	if (draft.documents.length > 0) parts.push(plural(t, 'shareTo.oneDocument', 'shareTo.documents', draft.documents.length));
	if (!body && draft.links.length > 0) parts.push(plural(t, 'shareTo.oneLink', 'shareTo.links', draft.links.length));

	const andMore = (name: string, count: number): string => (count > 1 ? t('shareTo.andMore').replace('{name}', name).replace('{count}', String(count - 1)) : name);
	let detail = '';
	let icon = faNoteSticky;
	if (body) {
		detail = firstLine(body);
	} else if (draft.images.length > 0) {
		detail = andMore(draft.images[0].name || '', draft.images.length);
	} else if (draft.documents.length > 0) {
		const file = draft.documents[0];
		detail = draft.documents.length === 1 ? `${file.name} · ${formatBytes(file.size)}` : andMore(file.name, draft.documents.length);
		icon = faFileLines;
	} else if (draft.links.length > 0) {
		detail = draft.links[0].replace(/^https?:\/\//i, '');
		icon = faLink;
	}
	return { what: parts.join(' · ') || t('shareTo.nothing'), detail, icon };
}

/** A photo share shows its first photo; the URL lives as long as the screen. */
function useFirstImageUrl(draft: ShareDraft): string | null {
	const file = draft.images[0] ?? null;
	const [url, setUrl] = React.useState<string | null>(null);
	React.useEffect(() => {
		if (!file || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
			setUrl(null);
			return;
		}
		const next = URL.createObjectURL(file);
		setUrl(next);
		return () => URL.revokeObjectURL(next);
	}, [file]);
	return url;
}

/**
 * What goes up the moment a share opens the app, before the share has been read: the screen's own
 * top bar, and the summary card in the place the real one will take, saying it's on its way. The
 * real screen then replaces it with nothing moving: the summary fills the card, and the rest
 * appears in the empty space below. Without it the grid showed first and the screen landed on top
 * of it a moment later, long enough to wonder whether something had broken (his report,
 * 2026-12-22).
 */
export function ShareArrivingCover(props: { onClose: () => void }): React.JSX.Element {
	const { t } = useI18n();
	const { onClose } = props;
	useBodyScrollLock(true);
	React.useEffect(() => {
		const onKeyDown = (event: KeyboardEvent): void => {
			if (event.key === 'Escape') onClose();
		};
		window.addEventListener('keydown', onKeyDown);
		return () => window.removeEventListener('keydown', onKeyDown);
	}, [onClose]);
	return (
		<div className={styles.screen} role="dialog" aria-modal="true" aria-labelledby="share-destination-title" aria-busy="true">
			<header className={styles.topbar}>
				<button type="button" className={styles.close} onClick={onClose} aria-label={t('shareTo.close')}>
					<FontAwesomeIcon icon={faXmark} />
				</button>
				<h2 id="share-destination-title" className={styles.title}>{t('shareTo.title')}</h2>
			</header>
			<div className={styles.body}>
				<div className={styles.summary}>
					<span className={styles.thumb} aria-hidden="true" />
					<span className={styles.summaryText}>
						<span className={styles.summaryWhat}>{t('shareTo.arriving')}</span>
					</span>
				</div>
			</div>
		</div>
	);
}

export function ShareDestinationScreen(props: Props): React.JSX.Element {
	const { t } = useI18n();
	const { draft, status, onClose, onPick } = props;
	const [query, setQuery] = React.useState('');
	useBodyScrollLock(true);

	React.useEffect(() => {
		const onKeyDown = (event: KeyboardEvent): void => {
			if (event.key === 'Escape') onClose();
		};
		window.addEventListener('keydown', onKeyDown);
		return () => window.removeEventListener('keydown', onKeyDown);
	}, [onClose]);

	// Read once, when the screen opens (see the comment at the top). Lazy state, not memos, so a
	// parent re-render with fresh array identities can't rebuild them under the user's finger.
	const [recent] = React.useState<ShareTarget[]>(() => {
		const context = { workspaceId: props.workspaceId, workspaceCanEdit: props.workspaceCanEdit, sharedPlacements: props.sharedPlacements };
		return readShareDestinations(props.authUserId).slice(0, RECENT_SHOWN).map((entry) => targetFromDestination(entry, context));
	});
	// `known` is false when this device has never drawn the grid for this workspace (no snapshot):
	// then an empty list means "don't know", not "no notes", and the screen just points at search.
	const [inWorkspace] = React.useState<{ rows: ShareTarget[]; known: boolean }>(() => {
		const snapshot = readWorkspaceRenderSnapshot(props.workspaceId);
		return {
			known: snapshot !== null,
			rows: workspaceTargets({
				snapshot,
				workspaceId: props.workspaceId,
				workspaceCanEdit: props.workspaceCanEdit,
				sharedPlacements: props.sharedPlacements,
				docs: { hasDoc: (id) => props.manager.hasDoc(id), getDoc: (id) => props.manager.getDoc(id) },
			}),
		};
	});

	const search = useShareNoteSearch({
		query,
		manager: props.manager,
		authUserId: props.authUserId,
		workspaceId: props.workspaceId,
		workspaceName: props.workspaceName,
		workspaceCanEdit: props.workspaceCanEdit,
		collections: props.collections,
		labels: props.labels,
		sharedPlacements: props.sharedPlacements,
		offlineMode: props.offlineMode,
	});
	const searching = query.trim().length > 0;
	const summary = describeShare(draft, t);
	const imageUrl = useFirstImageUrl(draft);
	const busyDocId = status && status.state !== 'error' ? status.docId : null;

	const renderRow = (target: ShareTarget, keyPrefix: string): React.ReactNode => {
		const fits = canShareIntoType(draft, target.type);
		const available = target.canEdit && fits;
		const rowStatus = status && status.docId === target.docId ? status : null;
		const typeLabel = target.type === 'checklist' ? t('shareTo.typeChecklist') : target.type === 'drawing' ? t('shareTo.typeDrawing') : t('shareTo.typeNote');
		let meta = target.archived ? `${typeLabel} · ${t('shareTo.archived')}` : typeLabel;
		if (!target.canEdit) meta = t('shareTo.viewOnly');
		else if (!fits) meta = t('shareTo.drawingNoText');
		if (rowStatus?.state === 'working') meta = t('shareTo.working');
		if (rowStatus?.state === 'waiting') meta = t('shareTo.waiting');
		if (rowStatus?.state === 'error') meta = rowStatus.message;
		const otherWorkspace = target.openWorkspaceId !== props.workspaceId;
		const tag = otherWorkspace ? props.workspaceNameById.get(target.openWorkspaceId) ?? '' : '';
		const heading = target.title || target.preview || t('shareTo.untitled');
		return (
			<li key={`${keyPrefix}:${target.docId}`}>
				<button
					type="button"
					className={styles.row}
					data-unavailable={available ? undefined : 'true'}
					data-busy={busyDocId === target.docId ? 'true' : undefined}
					data-error={rowStatus?.state === 'error' ? 'true' : undefined}
					disabled={!available}
					aria-busy={busyDocId === target.docId}
					onClick={() => onPick(target)}
				>
					<span className={styles.rowIcon} aria-hidden="true"><FontAwesomeIcon icon={TYPE_ICON[target.type]} /></span>
					<span className={styles.rowText}>
						<span className={styles.rowTitle} data-untitled={target.title ? undefined : 'true'}>{heading}</span>
						<span className={styles.rowMeta}>{meta}</span>
					</span>
					{tag ? <span className={styles.tag}>{tag}</span> : null}
				</button>
			</li>
		);
	};

	return (
		<div className={styles.screen} role="dialog" aria-modal="true" aria-labelledby="share-destination-title">
			<header className={styles.topbar}>
				<button type="button" className={styles.close} onClick={onClose} aria-label={t('shareTo.close')}>
					<FontAwesomeIcon icon={faXmark} />
				</button>
				<h2 id="share-destination-title" className={styles.title}>{t('shareTo.title')}</h2>
			</header>
			<div className={styles.body}>
				<div className={styles.summary}>
					<span className={styles.thumb} aria-hidden="true">
						{imageUrl ? <img src={imageUrl} alt="" /> : <FontAwesomeIcon icon={summary.icon} />}
					</span>
					<span className={styles.summaryText}>
						<span className={styles.summaryWhat}>{summary.what}</span>
						{summary.detail ? <span className={styles.summaryDetail}>{summary.detail}</span> : null}
					</span>
				</div>

				<label className={styles.search}>
					<FontAwesomeIcon icon={faMagnifyingGlass} className={styles.searchIcon} aria-hidden="true" />
					<input
						type="search"
						className={styles.searchInput}
						value={query}
						onChange={(event) => setQuery(event.target.value)}
						placeholder={t('shareTo.searchPlaceholder')}
						aria-label={t('shareTo.searchPlaceholder')}
						enterKeyHint="search"
						autoComplete="off"
					/>
				</label>

				{searching ? (
					<>
						{search.rows.length > 0 ? <ul className={styles.list}>{search.rows.map((target) => renderRow(target, 'search'))}</ul> : null}
						{/* Underneath the rows, never above them: a status line appearing over the list would push it down. */}
						{search.busy ? <p className={styles.note}>{t('shareTo.searching')}</p> : null}
						{!search.busy && search.rows.length === 0 && search.rowsQuery === query.trim() ? <p className={styles.note}>{t('shareTo.noMatches')}</p> : null}
						{!search.busy && search.deviceOnly ? <p className={styles.note}>{t('shareTo.deviceOnly')}</p> : null}
					</>
				) : (
					<>
						<button type="button" className={styles.newNote} onClick={props.onNewNote}>
							<span className={styles.newNoteIcon} aria-hidden="true"><FontAwesomeIcon icon={faPlus} /></span>
							{t('shareTo.newNote')}
						</button>
						{recent.length > 0 ? (
							<section aria-labelledby="share-destination-recent">
								<h3 id="share-destination-recent" className={styles.label}>{t('shareTo.recent')}</h3>
								<ul className={styles.list}>{recent.map((target) => renderRow(target, 'recent'))}</ul>
							</section>
						) : null}
						<section aria-labelledby="share-destination-workspace">
							<h3 id="share-destination-workspace" className={styles.label}>{t('shareTo.inWorkspace').replace('{name}', props.workspaceName)}</h3>
							{inWorkspace.rows.length > 0 ? <ul className={styles.list}>{inWorkspace.rows.map((target) => renderRow(target, 'workspace'))}</ul> : null}
							{inWorkspace.rows.length === 0 && inWorkspace.known ? <p className={styles.note}>{t('shareTo.workspaceEmpty')}</p> : null}
							<p className={styles.note}>{t('shareTo.searchForMore')}</p>
						</section>
					</>
				)}
			</div>
		</div>
	);
}
