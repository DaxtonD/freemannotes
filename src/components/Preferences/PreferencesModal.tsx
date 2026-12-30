import React from 'react';
import { useBodyScrollLock } from '../../core/useBodyScrollLock';
import { useBackdropDismiss } from '../../core/backdropDismiss';
import type { EditorToolbarMode } from '../../core/deviceAppearancePreferences';
import { fetchAboutHudStats, type AboutHudStatsResponse, devClearAllNotifications, devClearInbox } from '../../core/noteManagementApi';
import { readPwaDebugLog, clearPwaDebugLog, getPwaDebugEnabled, setPwaDebugEnabled } from '../../core/pwa';
import { formatSyncBreadcrumbs } from '../../core/syncBreadcrumbs';
import {
	auditOrphanDocuments,
	purgeOrphanDocuments,
	type OrphanAudit,
} from '../../core/orphanDocumentApi';
import { NOTE_GRID_LAYOUT_CACHE_KEY_PREFIX } from '../../core/noteGridLayoutCache';
import { flushOrphanedNoteLinkPreviews } from '../../core/noteLinkApi';
import { clearAllPendingSelfMentions } from '../../core/pendingSelfMentions';
import { useBubbleMenuEnabled, setBubbleMenuEnabled } from '../../core/useBubbleMenuPreference';
import { AccessKeysSection } from './AccessKeysSection';
import { LockSection } from './LockSection';
import { EncryptionSection } from './EncryptionSection';
import { NotificationsSection } from './NotificationsSection';
import { StorageSection } from './StorageSection';
import { SupportSection } from './SupportSection';
import { BUG_REPORT_URL } from '../../core/projectLinks';
import { getEncryptedWorkspacesEnabled } from '../../core/instanceConfig';
import styles from './PreferencesModal.module.css';

type ConnectionState = 'connected' | 'connecting' | 'offline';

type PreferencesSection =
	| 'install'
	| 'about'
	| 'user'
	| 'appearance'
	| 'editor'
	| 'notifications'
	| 'note-management'
	| 'storage'
	| 'import'
	| 'access-keys'
	| 'lock'
	| 'encryption'
	| 'support';

type SectionConfig = {
	id: PreferencesSection;
	labelKey: string;
};

const sections: readonly SectionConfig[] = [
	{ id: 'install', labelKey: 'prefs.installApp' },
	{ id: 'about', labelKey: 'prefs.about' },
	{ id: 'user', labelKey: 'prefs.user' },
	{ id: 'appearance', labelKey: 'prefs.appearance' },
	{ id: 'editor', labelKey: 'prefs.editor' },
	{ id: 'notifications', labelKey: 'prefs.notifications' },
	{ id: 'note-management', labelKey: 'prefs.noteManagement' },
	{ id: 'storage', labelKey: 'prefs.storage' },
	{ id: 'import', labelKey: 'importExport.prefsTitle' },
	{ id: 'lock', labelKey: 'prefs.lock' },
	{ id: 'encryption', labelKey: 'prefs.encryption' },
	{ id: 'access-keys', labelKey: 'prefs.accessKeys' },
	{ id: 'support', labelKey: 'prefs.support' },
];

export type PreferencesModalProps = {
	isOpen: boolean;
	onClose: () => void;
	/** Direct close — bypasses history.back() so the X feels like an instant dismiss. */
	onCloseDirect?: () => void;
	t: (key: string) => string;
	/**
	 * The workspace the USER is looking at, for the maintenance tools.
	 *
	 * Passed explicitly rather than letting the server fall back to the session's workspace,
	 * because those two legitimately differ — an offline workspace switch that has not synced
	 * yet leaves the JWT pointing elsewhere, and the first version of the note-digest endpoint
	 * returned a different workspace's notes for exactly that reason. A cleanup tool scanning
	 * the wrong workspace would be worse than useless.
	 */
	activeWorkspaceId?: string | null;
	isLightTheme?: boolean;
	quickDeleteChecklist: boolean;
	onQuickDeleteChecklistChange: (next: boolean) => void;
	showMarkdownToggle: boolean;
	onShowMarkdownToggleChange: (next: boolean) => void;
	editorToolbarMode: EditorToolbarMode;
	onEditorToolbarModeChange: (next: EditorToolbarMode) => void;
	noteCardCheckboxInteractions: boolean;
	onNoteCardCheckboxInteractionsChange: (next: boolean) => void;
	noteCardLinkInteractions: boolean;
	onNoteCardLinkInteractionsChange: (next: boolean) => void;
	noteCardCompletedInteractions: boolean;
	onNoteCardCompletedInteractionsChange: (next: boolean) => void;
	deleteAfterDays: number | null;
	onDeleteAfterDaysChange: (next: number | null) => void;
	installAvailable?: boolean;
	installMethod?: 'prompt' | 'ios' | null;
	installBusy?: boolean;
	onInstallApp?: () => void | Promise<void>;
	onOpenUser?: () => void;
	onOpenAppearance?: () => void;
	connectionState?: ConnectionState;
	/** Stable device identifier (from getDeviceId) used by the push settings panel. */
	deviceId?: string;
	// Optional admin/session actions.
	// These are injected by the App so Preferences can stay a mostly-presentational
	// component and not depend directly on auth/admin service logic.
	onUserManagement?: () => void;
	showUserManagement?: boolean;
	/** True for GlobalRole ADMIN. Distinct from showUserManagement on purpose: that one
	 *  controls a footer button, this one controls who sees instance telemetry, and
	 *  tying the two together means a change to either silently moves the other. */
	isGlobalAdmin?: boolean;
	userManagementDisabled?: boolean;
	showSendInvite?: boolean;
	onSendInvite?: () => void;
	onSignOut?: () => void;
	/** Scopes per-login device settings (document storage mode). */
	authUserId?: string | null;
	/** The person's encrypted workspaces, for a new recovery phrase (Encryption). */
	encryptedWorkspaceIds?: readonly string[];
	/** This device missed a new recovery phrase made elsewhere (Encryption offers to type it). */
	recoveryOutOfDate?: boolean;
	/** The server says this device was removed, unsigned (decision 55): Encryption warns. */
	unsignedRemoval?: boolean;
	/** This device's keys are its own and lost to another device's: the workspaces made under them (Encryption offers the set-up). */
	superseded?: readonly string[] | null;
	onSetUpThisDevice?: (startWith: 'device' | 'phrase') => void;
	onTypeNewPhrase?: () => void;
	/** The encrypted workspaces' names, for the list of the ones Start over locked (Encryption). */
	encryptedWorkspaceNames?: Readonly<Record<string, string>>;
	/** Opens "I found my old phrase" over Preferences. */
	onFindOldPhrase?: () => void;
	isSupporter?: boolean;
	supporterShowPublic?: boolean;
	onSupporterVisibilityChange?: (showPublic: boolean) => void;
	onInboxCleared?: () => void;
	onImportRequested?: () => void;
};

type SectionModalProps = {
	section: PreferencesSection;
	authUserId?: string | null;
	encryptedWorkspaceIds?: readonly string[];
	recoveryOutOfDate?: boolean;
	unsignedRemoval?: boolean;
	superseded?: readonly string[] | null;
	onSetUpThisDevice?: (startWith: 'device' | 'phrase') => void;
	onTypeNewPhrase?: () => void;
	encryptedWorkspaceNames?: Readonly<Record<string, string>>;
	onFindOldPhrase?: () => void;
	/**
	 * The workspace the USER is looking at, for the maintenance tools.
	 *
	 * Passed explicitly rather than letting the server use the session's workspace,
	 * because those two legitimately differ - an offline workspace switch that has not
	 * synced yet leaves the JWT pointing somewhere else, and the first version of the
	 * note-digest endpoint returned a different workspace's notes for exactly that
	 * reason. A cleanup tool scanning the wrong workspace would be worse than useless.
	 */
	activeWorkspaceId?: string | null;

	/** Gates the About panel's instance telemetry. See AboutSectionContent. */
	isGlobalAdmin?: boolean;
	onClose: () => void;
	/** Closes the whole preferences modal, not just the sub-section. */
	onCloseAll?: () => void;
	t: (key: string) => string;
	isLightTheme: boolean;
	quickDeleteChecklist: boolean;
	onQuickDeleteChecklistChange: (next: boolean) => void;
	showMarkdownToggle: boolean;
	onShowMarkdownToggleChange: (next: boolean) => void;
	editorToolbarMode: EditorToolbarMode;
	onEditorToolbarModeChange: (next: EditorToolbarMode) => void;
	noteCardCheckboxInteractions: boolean;
	onNoteCardCheckboxInteractionsChange: (next: boolean) => void;
	noteCardLinkInteractions: boolean;
	onNoteCardLinkInteractionsChange: (next: boolean) => void;
	noteCardCompletedInteractions: boolean;
	onNoteCardCompletedInteractionsChange: (next: boolean) => void;
	deleteAfterDays: number | null;
	onDeleteAfterDaysChange: (next: number | null) => void;
	installAvailable?: boolean;
	installMethod?: 'prompt' | 'ios' | null;
	installBusy?: boolean;
	onInstallApp?: () => void | Promise<void>;
	connectionState: ConnectionState;
	deviceId: string;
	isSupporter?: boolean;
	supporterShowPublic?: boolean;
	onSupporterVisibilityChange?: (showPublic: boolean) => void;
	onInboxCleared?: () => void;
	onImportRequested?: () => void;
};

const ABOUT_ICON_LIGHT = '/icons/app-header-light.png';
const ABOUT_ICON_DARK = '/icons/app-header-dark.png';
const ABOUT_WORDMARK = '/icons/freemannotes.png';
const VERSION_ICON_LIGHT = '/icons/version-light.png';
const VERSION_ICON_DARK = '/icons/version.png';

function formatBytes(bytes: number): string {
	const value = Number(bytes || 0);
	if (!Number.isFinite(value) || value <= 0) return '0 B';
	const units = ['B', 'K', 'M', 'G', 'T'];
	let index = 0;
	let scaled = value;
	while (scaled >= 1024 && index < units.length - 1) {
		scaled /= 1024;
		index += 1;
	}
	if (index === 0) {
		return `${Math.round(scaled)}B`;
	}
	const digits = scaled >= 100 ? 0 : scaled >= 10 ? 0 : 1;
	return `${scaled.toFixed(digits)}${units[index]}`;
}

function formatCompact(value: number): string {
	const numeric = Number(value || 0);
	if (!Number.isFinite(numeric)) return '0';
	return new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(numeric);
}

function formatUptime(seconds: number): string {
	const total = Math.max(0, Math.floor(Number(seconds || 0)));
	const days = Math.floor(total / 86400);
	const hours = Math.floor((total % 86400) / 3600);
	if (days > 0) return `${days}d ${hours}h`;
	const minutes = Math.floor((total % 3600) / 60);
	if (hours > 0) return `${hours}h ${minutes}m`;
	return `${Math.max(1, minutes)}m`;
}

function AboutSectionContent(props: {
	t: (key: string) => string;
	/**
	 * The workspace the USER is looking at, for the maintenance tools.
	 *
	 * Passed explicitly rather than letting the server use the session's workspace,
	 * because those two legitimately differ - an offline workspace switch that has not
	 * synced yet leaves the JWT pointing somewhere else, and the first version of the
	 * note-digest endpoint returned a different workspace's notes for exactly that
	 * reason. A cleanup tool scanning the wrong workspace would be worse than useless.
	 */
	activeWorkspaceId?: string | null;
	isLightTheme: boolean;
	connectionState: ConnectionState;
	deviceId: string;
	/** Whole-instance telemetry (the About HUD) is operator information: total users,
	 *  disk and database usage, process memory, uptime. Admins only. The server enforces
	 *  this too — /api/system/hud-stats 403s for everyone else — so this flag is about not
	 *  showing a panel of dashes to people who can't have the numbers, not about secrecy. */
	isGlobalAdmin: boolean;
	onInboxCleared?: () => void;
}): React.JSX.Element {
	const [hud, setHud] = React.useState<AboutHudStatsResponse | null>(null);
	const [hudLoading, setHudLoading] = React.useState(true);
	const [hudError, setHudError] = React.useState<string | null>(null);
	const [iconLoadFailed, setIconLoadFailed] = React.useState(false);
	const [iconRetryToken, setIconRetryToken] = React.useState(0);
	// Hidden developer tools: unlocked after 10 quick taps on the app icon.
	const [iconTapCount, setIconTapCount] = React.useState(0);
	const [devToolsUnlocked, setDevToolsUnlocked] = React.useState(false);
	const [devToolsRunning, setDevToolsRunning] = React.useState(false);
	const [devToolsResult, setDevToolsResult] = React.useState<string | null>(null);
	// ── Orphaned-document cleanup ─────────────────────────────────────────
	//
	// Two stages on purpose: scan and show, then require a second, separate confirmation
	// before anything is deleted. There is no trash behind this, so the list is shown with
	// dates, sizes and previews so a note worth keeping can be recognised before it goes.
	const [orphanAudit, setOrphanAudit] = React.useState<OrphanAudit | null>(null);
	const [orphanScanning, setOrphanScanning] = React.useState(false);
	const [orphanDeleting, setOrphanDeleting] = React.useState(false);
	const [orphanConfirmArmed, setOrphanConfirmArmed] = React.useState(false);

	const handleScanOrphans = React.useCallback(() => {
		const workspaceId = String(props.activeWorkspaceId || '').trim();
		if (!workspaceId) {
			setDevToolsResult('No active workspace to scan.');
			return;
		}
		setOrphanScanning(true);
		setOrphanConfirmArmed(false);
		setDevToolsResult(null);
		void (async () => {
			try {
				const audit = await auditOrphanDocuments(workspaceId);
				setOrphanAudit(audit);
				setDevToolsResult(
					audit.orphans.length === 0
						? 'No unreachable notes — the database matches the note list.'
						: `${audit.orphans.length} unreachable note${audit.orphans.length === 1 ? '' : 's'} found. Review the list below before deleting.`
				);
			} catch (error) {
				setOrphanAudit(null);
				setDevToolsResult(`Scan failed: ${error instanceof Error ? error.message : 'unknown error'}`);
			} finally {
				setOrphanScanning(false);
			}
		})();
	}, [props.activeWorkspaceId]);

	const handleDeleteOrphans = React.useCallback(() => {
		const workspaceId = String(props.activeWorkspaceId || '').trim();
		if (!workspaceId || !orphanAudit || orphanAudit.orphans.length === 0) return;
		// First press arms, second press deletes. Deliberately not a native confirm() — this
		// is a destructive bulk action and the list it applies to is on screen behind it.
		if (!orphanConfirmArmed) {
			setOrphanConfirmArmed(true);
			setDevToolsResult('Press again to permanently delete the notes listed below. This cannot be undone.');
			return;
		}
		setOrphanDeleting(true);
		void (async () => {
			try {
				// Exactly the ids on screen. The server re-checks each one and refuses any that
				// is live, so nothing that became reachable since the scan can be caught up.
				const result = await purgeOrphanDocuments(workspaceId, orphanAudit.orphans.map((entry) => entry.noteId));
				const refusedNote = result.refused.length > 0
					? ` ${result.refused.length} were skipped because they are no longer unreachable.`
					: '';
				setDevToolsResult(`Deleted ${result.deleted} unreachable note${result.deleted === 1 ? '' : 's'}.${refusedNote}`);
				const refreshed = await auditOrphanDocuments(workspaceId).catch(() => null);
				setOrphanAudit(refreshed);
			} catch (error) {
				setDevToolsResult(`Delete failed: ${error instanceof Error ? error.message : 'unknown error'}`);
			} finally {
				setOrphanDeleting(false);
				setOrphanConfirmArmed(false);
			}
		})();
	}, [orphanAudit, orphanConfirmArmed, props.activeWorkspaceId]);

	const [swDebugEnabled, setSwDebugEnabled] = React.useState(() => getPwaDebugEnabled());
	const iconTapTimerRef = React.useRef<number>(0);

	const handleIconTap = React.useCallback(() => {
		if (devToolsUnlocked) return;
		// Reset tap count if tapping slowly (> 1 second between taps).
		if (iconTapTimerRef.current) window.clearTimeout(iconTapTimerRef.current);
		iconTapTimerRef.current = window.setTimeout(() => {
			setIconTapCount(0);
		}, 1000);
		setIconTapCount((count) => {
			const next = count + 1;
			if (next >= 10) {
				window.clearTimeout(iconTapTimerRef.current);
				setDevToolsUnlocked(true);
			}
			return next;
		});
	}, [devToolsUnlocked]);

	const handleFlushOrphanedPreviews = React.useCallback(async () => {
		if (devToolsRunning) return;
		setDevToolsRunning(true);
		setDevToolsResult(null);
		try {
			const result = await flushOrphanedNoteLinkPreviews();
			setDevToolsResult(`Done — removed ${result.removed} of ${result.checked} link previews.`);
		} catch (err) {
			setDevToolsResult(`Error: ${err instanceof Error ? err.message : String(err)}`);
		} finally {
			setDevToolsRunning(false);
		}
	}, [devToolsRunning]);

	const handleClearAllNotifications = React.useCallback(async () => {
		if (devToolsRunning) return;
		setDevToolsRunning(true);
		setDevToolsResult(null);
		try {
			const [reminders, inbox] = await Promise.all([devClearAllNotifications(), devClearInbox()]);
			clearAllPendingSelfMentions();
			props.onInboxCleared?.();
			setDevToolsResult(`Done — cleared ${reminders.deleted} reminder${reminders.deleted === 1 ? '' : 's'} and archived ${inbox.archived} notification${inbox.archived === 1 ? '' : 's'}. Badge will reset.`);
		} catch (err) {
			setDevToolsResult(`Error: ${err instanceof Error ? err.message : String(err)}`);
		} finally {
			setDevToolsRunning(false);
		}
	}, [devToolsRunning, props.onInboxCleared]);

	const handleClearInbox = React.useCallback(async () => {
		if (devToolsRunning) return;
		setDevToolsRunning(true);
		setDevToolsResult(null);
		try {
			const result = await devClearInbox();
			props.onInboxCleared?.();
			setDevToolsResult(`Done — archived ${result.archived} inbox activit${result.archived === 1 ? 'y' : 'ies'}. Badge will reset.`);
		} catch (err) {
			setDevToolsResult(`Error: ${err instanceof Error ? err.message : String(err)}`);
		} finally {
			setDevToolsRunning(false);
		}
	}, [devToolsRunning, props.onInboxCleared]);

	// Clears the per-device card height cache from localStorage so every note card
	// is remeasured from scratch on the next load (fixes stale heights from URL
	// previews and other dynamic-content changes).
	const handleRemeasureCardHeights = React.useCallback(() => {
		if (devToolsRunning) return;
		// Two completely separate caches feed a card's height on load, and this
		// button used to only clear one of them (noteHeightCache.ts) — the other
		// (noteGridLayoutCache.ts, a per-workspace/view/device/density/viewport
		// snapshot of every note's rect) sat there fully intact, still seeding
		// whatever it had cached under the CSS/layout code from whenever it was
		// last written. That's exactly why clicking this never actually fixed a
		// long-lived account's resize-on-reopen/shift-while-scrolling reports —
		// it fixed half the bug. Now clears every scope this second cache could
		// possibly be holding, not just the one currently active.
		try {
			window.localStorage.removeItem(`freemannotes.noteHeights.${props.deviceId}`);
			for (const key of Object.keys(window.localStorage)) {
				if (key.startsWith(NOTE_GRID_LAYOUT_CACHE_KEY_PREFIX)) window.localStorage.removeItem(key);
			}
		} catch {
			// localStorage blocked — proceed with reload anyway
		}
		window.location.reload();
	}, [devToolsRunning, props.deviceId]);

	const handleToggleSwDebug = React.useCallback(() => {
		const next = !swDebugEnabled;
		setPwaDebugEnabled(next);
		setSwDebugEnabled(next);
		setDevToolsResult(next ? 'SW debug logging enabled — reproduce the issue, then copy the log.' : 'SW debug logging disabled.');
	}, [swDebugEnabled]);

	const handleCopyPwaDebugLog = React.useCallback(() => {
		const entries = readPwaDebugLog();
		const text = entries.length === 0
			? '(no PWA debug log entries)'
			: entries.map((e) => `${e.t} [${e.e}]${e.d ? ' ' + JSON.stringify(e.d) : ''}`).join('\n');
		navigator.clipboard.writeText(text).catch(() => {
			window.prompt('Copy this PWA debug log:', text);
		});
		setDevToolsResult(`Copied ${entries.length} log entries to clipboard.`);
	}, []);

	const handleClearPwaDebugLog = React.useCallback(() => {
		clearPwaDebugLog();
		setDevToolsResult('PWA debug log cleared.');
	}, []);

	// Deliberately NOT gated on the SW debug toggle below. The sync breadcrumbs are always
	// collecting, because the fault they exist for cannot be reproduced on demand - asking
	// someone to have switched logging on before a once-a-month bug strikes is a bad bet.
	const handleCopySyncBreadcrumbs = React.useCallback(() => {
		const text = formatSyncBreadcrumbs();
		navigator.clipboard.writeText(text).catch(() => {
			window.prompt('Copy these sync breadcrumbs:', text);
		});
		setDevToolsResult(props.t('prefs.devToolsSyncBreadcrumbsCopied'));
	}, [props]);

	const fetchHud = React.useCallback(async () => {
		setHudLoading(true);
		setHudError(null);
		try {
			const response = await fetchAboutHudStats();
			setHud(response);
			setHudLoading(false);
		} catch {
			setHudLoading(false);
			setHudError('Telemetry unavailable');
		}
	}, []);

	React.useEffect(() => {
		if (!props.isGlobalAdmin) return;
		if (props.connectionState === 'offline') {
			setHudLoading(false);
			setHudError('Telemetry unavailable');
			return;
		}

		if (props.connectionState === 'connected') {
			void fetchHud();
		}
	}, [fetchHud, props.connectionState, props.isGlobalAdmin]);

	React.useEffect(() => {
		if (!props.isGlobalAdmin) return;
		if (props.connectionState !== 'connected') return;
		const timer = window.setInterval(() => {
			void fetchHud();
		}, 30000);
		return () => {
			window.clearInterval(timer);
		};
	}, [fetchHud, props.connectionState, props.isGlobalAdmin]);

	React.useEffect(() => {
		if (props.connectionState !== 'connected') return;
		setIconLoadFailed(false);
		setIconRetryToken((value) => value + 1);
	}, [props.connectionState, props.isLightTheme]);

	const healthValue = React.useMemo(() => {
		if (props.connectionState === 'offline') return 25;
		if (props.connectionState === 'connecting' || hudLoading) return 50;
		if (hud?.status === 'ok') return 100;
		return 50;
	}, [hud, hudLoading, props.connectionState]);

	const hudItems = React.useMemo(() => {
		if (!hud) {
			return [
				{ key: 'db', label: 'DB', value: '--' },
				{ key: 'uploads', label: 'UPLOADS', value: '--' },
				{ key: 'rooms', label: 'ROOMS', value: '--' },
				{ key: 'images', label: 'IMAGES', value: '--' },
				{ key: 'docs', label: 'DOCS', value: '--' },
				{ key: 'workspaces', label: 'WORKSPACES', value: '--' },
			];
		}
		return [
			{ key: 'db', label: 'DB', value: formatBytes(hud.totals.dbStateBytes) },
			{ key: 'uploads', label: 'UPLOADS', value: formatBytes(hud.totals.uploadBytes) },
			{ key: 'rooms', label: 'ROOMS', value: formatCompact(hud.totals.documents) },
			{ key: 'images', label: 'IMAGES', value: formatCompact(hud.totals.noteImagesCount) },
			{ key: 'docs', label: 'DOCS', value: formatCompact(hud.totals.noteDocumentsCount) },
			{ key: 'workspaces', label: 'WORKSPACES', value: formatCompact(hud.totals.workspaces) },
		];
	}, [hud]);

	return (
		<div className={styles.aboutSection}>
			<h4 className={styles.aboutTitle}>{props.t('prefs.aboutTitle')}</h4>
			<div className={styles.aboutHeroGroup}>
				<div
					className={styles.aboutHero}
					aria-label={props.t('prefs.aboutBrandingAria')}
					style={{ cursor: devToolsUnlocked ? 'default' : 'pointer' }}
					onClick={handleIconTap}
				>
					<img
						key={`about-icon-${props.isLightTheme ? 'light' : 'dark'}-${iconRetryToken}`}
						src={iconLoadFailed ? (props.isLightTheme ? ABOUT_ICON_DARK : ABOUT_ICON_LIGHT) : (props.isLightTheme ? ABOUT_ICON_LIGHT : ABOUT_ICON_DARK)}
						alt={props.t('prefs.aboutIconAlt')}
						className={styles.aboutHeroIcon}
						onError={() => {
							setIconLoadFailed(true);
						}}
					/>
					<img
						src={ABOUT_WORDMARK}
						alt=""
						role="presentation"
						className={styles.aboutHeroWordmark}
						onError={(event) => {
							event.currentTarget.style.display = 'none';
						}}
					/>
				</div>
				<div className={styles.aboutVersionRow} aria-label={props.t('prefs.aboutVersionAria')}>
					<img
						src={props.isLightTheme ? VERSION_ICON_LIGHT : VERSION_ICON_DARK}
						alt={props.t('prefs.aboutVersionIconAlt')}
						className={styles.aboutVersionIcon}
					/>
					<span className={styles.aboutVersionText}>
						{__APP_VERSION__} · {__BUILD_TAG__}
						{__IS_DEV_BUILD__ ? ' (dev)' : ''}
					</span>
					<span className="beta-pill">{props.t('prefs.aboutBeta')}</span>
				</div>
				{/* Beta: say so plainly, and give them somewhere to send what they find. */}
				<div className={styles.aboutBeta}>
					<p>{props.t('prefs.aboutBetaBlurb')}</p>
					<a className={styles.aboutBugLink} href={BUG_REPORT_URL} target="_blank" rel="noopener noreferrer">
						{props.t('prefs.reportBug')}
					</a>
				</div>
				{props.isGlobalAdmin ? (
				<div className={styles.aboutHudWrap}>
					<div className={styles.aboutHudGrid} role="status" aria-live="polite">
						{hudItems.map((item) => (
							<div key={item.key} className={styles.aboutHudCell}>
								<span className={styles.aboutHudLabel}>{item.label}</span>
								<span className={styles.aboutHudValue}>{item.value}</span>
							</div>
						))}
					</div>
					{hudError ? <div className={styles.aboutHudMeta}>{hudError}</div> : null}
				</div>
				) : null}
			</div>
			<div className={styles.aboutDescription}>
				<p>{props.t('prefs.aboutBodyLine1')}</p>
				<p>{props.t('prefs.aboutBodyLine2')}</p>
				<p>{props.t('prefs.aboutBodyLine3')}</p>
				<p>{props.t('prefs.aboutBodyLine4')}</p>
				<p className={styles.aboutQuote}>{props.t('prefs.aboutBodyLine5')}</p>
			</div>
			{props.isGlobalAdmin ? (
			<div className={styles.aboutFooterStats} aria-live="polite">
				<div className={styles.aboutFooterGroup}>
					<div className={styles.aboutFooterCell}>
						<span className={styles.aboutFooterLabel}>HEALTH</span>
						<span className={styles.aboutFooterValue}>{healthValue}</span>
					</div>
					<div className={styles.aboutFooterCell}>
						<span className={styles.aboutFooterLabel}>MEMORY</span>
						<span className={styles.aboutFooterValue}>{hud ? formatBytes(hud.process.rssBytes) : '--'}</span>
					</div>
				</div>
				<div className={`${styles.aboutFooterGroup} ${styles.aboutFooterGroupRight}`}>
					<div className={styles.aboutFooterCell}>
						<span className={styles.aboutFooterLabel}>UPTIME</span>
						<span className={styles.aboutFooterValue}>{hud ? formatUptime(hud.uptimeSeconds) : '--'}</span>
					</div>
					<div className={styles.aboutFooterCell}>
						<span className={styles.aboutFooterLabel}>USERS</span>
						<span className={styles.aboutFooterValue}>{hud ? formatCompact(hud.totals.users) : '--'}</span>
					</div>
				</div>
			</div>
			) : null}
			{devToolsUnlocked ? (
				<div style={{ marginTop: '20px', padding: '12px 14px', border: '1px solid rgba(128,128,128,0.25)', borderRadius: '8px', background: 'rgba(0,0,0,0.03)' }}>
					<p style={{ margin: '0 0 10px', fontSize: '11px', fontWeight: 600, letterSpacing: '0.08em', textTransform: 'uppercase', opacity: 0.5 }}>{props.t('prefs.devToolsSection')}</p>
					<div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
						<button
							type="button"
							className={styles.footerButton}
							disabled={devToolsRunning || props.connectionState !== 'connected'}
							onClick={() => { void handleFlushOrphanedPreviews(); }}
						>
							{props.t('prefs.devToolsClearOrphanedPreviews')}
						</button>
						<button
							type="button"
							className={styles.footerButton}
							disabled={devToolsRunning || props.connectionState !== 'connected'}
							onClick={() => { void handleClearAllNotifications(); }}
						>
							{props.t('prefs.devToolsForceClearNotifications')}
						</button>
						<button
							type="button"
							className={styles.footerButton}
							disabled={devToolsRunning || props.connectionState !== 'connected'}
							onClick={() => { void handleClearInbox(); }}
						>
							{props.t('prefs.devToolsClearInbox')}
						</button>
						<button
							type="button"
							className={styles.footerButton}
							disabled={devToolsRunning}
							onClick={handleRemeasureCardHeights}
						>
							{props.t('prefs.devToolsRemeasureCardHeights')}
						</button>
						<button
							type="button"
							className={styles.footerButton}
							onClick={handleToggleSwDebug}
						>
							{props.t(swDebugEnabled ? 'prefs.devToolsDisableSwDebug' : 'prefs.devToolsEnableSwDebug')}
						</button>
						<button
							type="button"
							className={styles.footerButton}
							disabled={!swDebugEnabled}
							onClick={handleCopyPwaDebugLog}
						>
							{props.t('prefs.devToolsCopySwLog')}
						</button>
						<button
							type="button"
							className={styles.footerButton}
							disabled={!swDebugEnabled}
							onClick={handleClearPwaDebugLog}
						>
							{props.t('prefs.devToolsClearSwLog')}
						</button>
						<button
							type="button"
							className={styles.footerButton}
							onClick={handleCopySyncBreadcrumbs}
						>
							{props.t('prefs.devToolsCopySyncBreadcrumbs')}
						</button>
						<button
							type="button"
							className={styles.footerButton}
							disabled={orphanScanning || orphanDeleting}
							onClick={handleScanOrphans}
						>
							{props.t('prefs.devToolsScanOrphans')}
						</button>
						{devToolsRunning ? <p style={{ margin: '4px 0 0', fontSize: '13px', opacity: 0.75 }}>{props.t('prefs.devToolsRunning')}</p> : null}
					</div>
					{orphanAudit ? (
						<div style={{ marginTop: '12px', fontSize: '13px' }}>
							<p style={{ margin: '0 0 6px' }}>
								<strong>{props.t('prefs.devToolsOrphanHeading')}</strong>
							</p>
							<ul style={{ margin: '0 0 8px', paddingLeft: '18px', opacity: 0.8, lineHeight: 1.5 }}>
								<li>{`${props.t('prefs.devToolsOrphanInNoteList')}: ${orphanAudit.registryNoteCount ?? '?'}`}</li>
								<li>{`${props.t('prefs.devToolsOrphanInDatabase')}: ${orphanAudit.documentNoteRows}`}</li>
								<li>{`${props.t('prefs.devToolsOrphanAttachedDrawings')}: ${orphanAudit.attachedDrawings}`}</li>
								<li>{`${props.t('prefs.devToolsOrphanTooRecent')}: ${orphanAudit.skippedTooRecent}`}</li>
								<li><strong>{`${props.t('prefs.devToolsOrphanUnreachable')}: ${orphanAudit.orphans.length}`}</strong></li>
							</ul>
							{orphanAudit.orphans.length > 0 ? (
								<>
									<div
										style={{
											maxHeight: '240px',
											overflowY: 'auto',
											overscrollBehavior: 'contain',
											border: '1px solid var(--color-border, rgba(127,127,127,0.3))',
											borderRadius: '6px',
											padding: '8px',
											marginBottom: '8px',
										}}
									>
										{orphanAudit.orphans.map((entry) => (
											<div key={entry.docId} style={{ padding: '6px 0', borderBottom: '1px solid rgba(127,127,127,0.15)' }}>
												<div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'baseline' }}>
													<span style={{ fontWeight: 600 }}>
														{entry.title.trim().length > 0 ? entry.title : props.t('prefs.devToolsOrphanUntitled')}
													</span>
													<span style={{ opacity: 0.6, fontSize: '12px' }}>
														{`${entry.type} · ${entry.createdAt.slice(0, 10)} · ${Math.max(1, Math.round(entry.bytes / 1024))} KB`}
														{entry.trashed ? ` · ${props.t('prefs.devToolsOrphanWasTrashed')}` : ''}
														{!entry.hasContent ? ` · ${props.t('prefs.devToolsOrphanEmpty')}` : ''}
													</span>
												</div>
												{entry.preview.trim().length > 0 ? (
													<div style={{ opacity: 0.65, fontSize: '12px', marginTop: '2px' }}>{entry.preview}</div>
												) : null}
											</div>
										))}
									</div>
									<button
										type="button"
										className={styles.footerButton}
										disabled={orphanDeleting || orphanScanning}
										onClick={handleDeleteOrphans}
										style={orphanConfirmArmed ? { borderColor: 'var(--color-danger, #d9534f)', color: 'var(--color-danger, #d9534f)' } : undefined}
									>
										{props.t(orphanConfirmArmed ? 'prefs.devToolsOrphanConfirmDelete' : 'prefs.devToolsOrphanDelete')}
									</button>
								</>
							) : null}
						</div>
					) : null}
					{devToolsResult ? <p style={{ margin: '8px 0 0', fontSize: '13px', opacity: 0.75 }}>{devToolsResult}</p> : null}
				</div>
			) : null}
		</div>
	);
}

function getVisibleSections(installAvailable: boolean, importAvailable: boolean, encryptionAvailable: boolean): readonly SectionConfig[] {
	return sections.filter((section) => {
		if (section.id === 'install' && !installAvailable) return false;
		if (section.id === 'import' && !importAvailable) return false;
		if (section.id === 'encryption' && !encryptionAvailable) return false;
		return true;
	});
}

function EditorSectionContent(props: {
	t: (key: string) => string;
	quickDeleteChecklist: boolean;
	onQuickDeleteChecklistChange: (next: boolean) => void;
	showMarkdownToggle: boolean;
	onShowMarkdownToggleChange: (next: boolean) => void;
	editorToolbarMode: EditorToolbarMode;
	onEditorToolbarModeChange: (next: EditorToolbarMode) => void;
	noteCardCheckboxInteractions: boolean;
	onNoteCardCheckboxInteractionsChange: (next: boolean) => void;
	noteCardLinkInteractions: boolean;
	onNoteCardLinkInteractionsChange: (next: boolean) => void;
	noteCardCompletedInteractions: boolean;
	onNoteCardCompletedInteractionsChange: (next: boolean) => void;
}): React.JSX.Element {
	const bubbleEnabled = useBubbleMenuEnabled();
	return (
		<div className={styles.editorSection}>
			<label className={styles.toggleRow}>
				<span className={styles.toggleLabel}>
					<span className={styles.toggleTitle}>{props.t('prefs.editorToolbarMode')}</span>
					<span className={styles.toggleDescription}>{props.t('prefs.editorToolbarModeDescription')}</span>
				</span>
				<select
					className={styles.selectControl}
					value={props.editorToolbarMode}
					onChange={(event) => props.onEditorToolbarModeChange(event.target.value as EditorToolbarMode)}
				>
					<option value="full">{props.t('prefs.editorToolbarModeFull')}</option>
					<option value="condensed">{props.t('prefs.editorToolbarModeCondensed')}</option>
				</select>
			</label>
			<label className={styles.toggleRow}>
				<span className={styles.toggleLabel}>
					<span className={styles.toggleTitle}>{props.t('prefs.bubbleMenu')}</span>
					<span className={styles.toggleDescription}>{props.t('prefs.bubbleMenuDescription')}</span>
				</span>
				<input
					type="checkbox"
					checked={bubbleEnabled}
					onChange={(e) => setBubbleMenuEnabled(e.target.checked)}
					className={styles.toggleCheckbox}
				/>
			</label>
			<label className={styles.toggleRow}>
				<span className={styles.toggleLabel}>
					<span className={styles.toggleTitle}>{props.t('prefs.noteCardCheckboxInteractions')}</span>
					<span className={styles.toggleDescription}>{props.t('prefs.noteCardCheckboxInteractionsDescription')}</span>
				</span>
				<input
					type="checkbox"
					checked={props.noteCardCheckboxInteractions}
					onChange={(e) => props.onNoteCardCheckboxInteractionsChange(e.target.checked)}
					className={styles.toggleCheckbox}
				/>
			</label>
			<label className={styles.toggleRow}>
				<span className={styles.toggleLabel}>
					<span className={styles.toggleTitle}>{props.t('prefs.noteCardLinkInteractions')}</span>
					<span className={styles.toggleDescription}>{props.t('prefs.noteCardLinkInteractionsDescription')}</span>
				</span>
				<input
					type="checkbox"
					checked={props.noteCardLinkInteractions}
					onChange={(e) => props.onNoteCardLinkInteractionsChange(e.target.checked)}
					className={styles.toggleCheckbox}
				/>
			</label>
			<label className={styles.toggleRow}>
				<span className={styles.toggleLabel}>
					<span className={styles.toggleTitle}>{props.t('prefs.noteCardCompletedInteractions')}</span>
					<span className={styles.toggleDescription}>{props.t('prefs.noteCardCompletedInteractionsDescription')}</span>
				</span>
				<input
					type="checkbox"
					checked={props.noteCardCompletedInteractions}
					onChange={(e) => props.onNoteCardCompletedInteractionsChange(e.target.checked)}
					className={styles.toggleCheckbox}
				/>
			</label>
			<label className={styles.toggleRow}>
				<span className={styles.toggleLabel}>
					<span className={styles.toggleTitle}>{props.t('prefs.quickDeleteChecklist')}</span>
					<span className={styles.toggleDescription}>{props.t('prefs.quickDeleteChecklistDescription')}</span>
				</span>
				<input
					type="checkbox"
					checked={props.quickDeleteChecklist}
					onChange={(e) => props.onQuickDeleteChecklistChange(e.target.checked)}
					className={styles.toggleCheckbox}
				/>
			</label>
			<label className={styles.toggleRow}>
				<span className={styles.toggleLabel}>
					<span className={styles.toggleTitle}>{props.t('prefs.showMarkdownToggle')}</span>
					<span className={styles.toggleDescription}>{props.t('prefs.showMarkdownToggleDescription')}</span>
				</span>
				<input
					type="checkbox"
					checked={props.showMarkdownToggle}
					onChange={(e) => props.onShowMarkdownToggleChange(e.target.checked)}
					className={styles.toggleCheckbox}
				/>
			</label>
		</div>
	);
}

function NoteManagementSectionContent(props: {
	t: (key: string) => string;
	deleteAfterDays: number | null;
	onDeleteAfterDaysChange: (next: number | null) => void;
}): React.JSX.Element {
	const value = props.deleteAfterDays == null ? 'never' : String(props.deleteAfterDays);
	return (
		<div className={styles.editorSection}>
			<label className={styles.toggleRow}>
				<span className={styles.toggleLabel}>
					<span className={styles.toggleTitle}>{props.t('prefs.emptyTrashAfter')}</span>
					<span className={styles.toggleDescription}>{props.t('prefs.emptyTrashAfterDescription')}</span>
				</span>
				<select
					className={styles.selectControl}
					value={value}
					onChange={(event) => {
						const nextValue = event.target.value;
						props.onDeleteAfterDaysChange(nextValue === 'never' ? null : Number(nextValue));
					}}
				>
					<option value="7">{props.t('prefs.emptyTrashAfter7Days')}</option>
					<option value="14">{props.t('prefs.emptyTrashAfter14Days')}</option>
					<option value="30">{props.t('prefs.emptyTrashAfter30Days')}</option>
					<option value="never">{props.t('prefs.emptyTrashAfterNever')}</option>
				</select>
			</label>
		</div>
	);
}

function InstallSectionContent(props: {
	t: (key: string) => string;
	installMethod: 'prompt' | 'ios' | null;
	installBusy: boolean;
	onInstallApp?: () => void | Promise<void>;
}): React.JSX.Element {
	if (props.installMethod === 'ios') {
		return (
			<div className={styles.installSection}>
				<p className={styles.installDescription}>{props.t('prefs.installIosBody')}</p>
				<ol className={styles.installSteps}>
					<li>{props.t('prefs.installIosStep1')}</li>
					<li>{props.t('prefs.installIosStep2')}</li>
				</ol>
			</div>
		);
	}

	return (
		<div className={styles.installSection}>
			<p className={styles.installDescription}>{props.t('prefs.installPromptBody')}</p>
			<button
				type="button"
				className={styles.installAction}
				onClick={() => props.onInstallApp?.()}
				disabled={props.installBusy}
			>
				{props.installBusy ? props.t('common.loading') : props.t('prefs.installNow')}
			</button>
		</div>
	);
}

function ImportSectionContent(props: { t: (key: string) => string; onImportRequested?: () => void }): React.JSX.Element {
	return (
		<div>
			<p style={{ fontSize: '0.88rem', color: 'var(--color-text-muted)', lineHeight: 1.5, marginBottom: 12 }}>
				{props.t('importExport.importDescription')}
			</p>
			<button
				type="button"
				style={{ padding: '9px 18px', borderRadius: 8, border: 'none', background: 'var(--color-accent)', color: 'var(--color-on-accent, #fff)', fontWeight: 600, fontSize: '0.88rem', cursor: 'pointer' }}
				onClick={() => props.onImportRequested?.()}
			>
				{props.t('importExport.importSectionTitle')}
			</button>
		</div>
	);
}

function SectionModal(props: SectionModalProps): React.JSX.Element {
	// Only the open section's title: an open section was listed, so encryption counts as available here.
	const sectionConfig = getVisibleSections(Boolean(props.installAvailable), Boolean(props.onImportRequested), true).find((item) => item.id === props.section);
	const sectionTitle = sectionConfig ? props.t(sectionConfig.labelKey) : props.t('prefs.title');
	// Only a press that starts and ends beside the window closes it (core/backdropDismiss.ts).
	const backdrop = useBackdropDismiss(props.onClose);

	return (
		<div className={styles.subOverlay} role="presentation" {...backdrop}>
			<section className={styles.subModal} role="dialog" aria-modal="true" aria-label={sectionTitle} onClick={(e) => e.stopPropagation()}>
				<header className={styles.subHeader}>
					<h3 className={styles.subTitle}>{sectionTitle}</h3>
					<button type="button" className={styles.iconButton} onClick={props.onCloseAll ?? props.onClose} aria-label={props.t('common.close')}>
						✕
					</button>
				</header>

				<div className={styles.subModalBody}>
					{props.section === 'install' && props.installAvailable ? (
						<InstallSectionContent
							t={props.t}
							installMethod={props.installMethod ?? null}
							installBusy={Boolean(props.installBusy)}
							onInstallApp={props.onInstallApp}
						/>
					) : props.section === 'editor' ? (
						<EditorSectionContent
							t={props.t}
							quickDeleteChecklist={props.quickDeleteChecklist}
							onQuickDeleteChecklistChange={props.onQuickDeleteChecklistChange}
							showMarkdownToggle={props.showMarkdownToggle}
							onShowMarkdownToggleChange={props.onShowMarkdownToggleChange}
							editorToolbarMode={props.editorToolbarMode}
							onEditorToolbarModeChange={props.onEditorToolbarModeChange}
							noteCardCheckboxInteractions={props.noteCardCheckboxInteractions}
							onNoteCardCheckboxInteractionsChange={props.onNoteCardCheckboxInteractionsChange}
							noteCardLinkInteractions={props.noteCardLinkInteractions}
							onNoteCardLinkInteractionsChange={props.onNoteCardLinkInteractionsChange}
							noteCardCompletedInteractions={props.noteCardCompletedInteractions}
							onNoteCardCompletedInteractionsChange={props.onNoteCardCompletedInteractionsChange}
						/>
					) : props.section === 'note-management' ? (
						<NoteManagementSectionContent
							t={props.t}
							deleteAfterDays={props.deleteAfterDays}
							onDeleteAfterDaysChange={props.onDeleteAfterDaysChange}
						/>
					) : props.section === 'storage' ? (
						<StorageSection t={props.t} authUserId={props.authUserId} />
					) : props.section === 'about' ? (
						<AboutSectionContent
							t={props.t}
							activeWorkspaceId={props.activeWorkspaceId}
							isLightTheme={props.isLightTheme}
							connectionState={props.connectionState}
							deviceId={props.deviceId}
							isGlobalAdmin={props.isGlobalAdmin === true}
							onInboxCleared={props.onInboxCleared}
						/>
					) : props.section === 'notifications' ? (
						<NotificationsSection
							t={props.t}
							deviceId={props.deviceId}
							connectionState={props.connectionState}
						/>
					) : props.section === 'import' ? (
						<ImportSectionContent
							t={props.t}
							onImportRequested={props.onImportRequested}
						/>
					) : props.section === 'access-keys' ? (
						<AccessKeysSection t={props.t} connectionState={props.connectionState} />
					) : props.section === 'lock' ? (
						<LockSection t={props.t} authUserId={props.authUserId ?? null} connectionState={props.connectionState} />
					) : props.section === 'encryption' ? (
						<EncryptionSection t={props.t} authUserId={props.authUserId ?? null} connectionState={props.connectionState} encryptedWorkspaceIds={props.encryptedWorkspaceIds} recoveryOutOfDate={props.recoveryOutOfDate} onTypeNewPhrase={props.onTypeNewPhrase} unsignedRemoval={props.unsignedRemoval} superseded={props.superseded} onSetUp={props.onSetUpThisDevice} encryptedWorkspaceNames={props.encryptedWorkspaceNames} onFindOldPhrase={props.onFindOldPhrase} />
					) : props.section === 'support' ? (
						<SupportSection
							t={props.t}
							isSupporter={props.isSupporter ?? false}
							supporterShowPublic={props.supporterShowPublic ?? false}
							onVisibilityChange={props.onSupporterVisibilityChange ?? (() => {})}
						/>
					) : (
						<div className={styles.subPlaceholder}>{props.t('prefs.comingSoon')}</div>
					)}
				</div>

				<footer className={styles.subFooter}>
					<button type="button" className={styles.subBackButton} onClick={props.onClose} aria-label={props.t('common.back')}>
						← {props.t('common.back')}
					</button>
				</footer>
			</section>
		</div>
	);
}

export function PreferencesModal(props: PreferencesModalProps): React.JSX.Element | null {
	const [activeSection, setActiveSection] = React.useState<PreferencesSection | null>(null);
	// Encryption is listed when this server makes encrypted workspaces (ENCRYPTED_WORKSPACES), or when
	// the person has some already: switching the server off never hides what they need to manage them.
	const hasEncryptedWorkspaces = (props.encryptedWorkspaceIds?.length ?? 0) > 0;
	const encryptionAvailable = React.useMemo(() => getEncryptedWorkspacesEnabled() || hasEncryptedWorkspaces, [props.isOpen, hasEncryptedWorkspaces]);
	const visibleSections = React.useMemo(
		() => getVisibleSections(Boolean(props.installAvailable), Boolean(props.onImportRequested), encryptionAvailable),
		[encryptionAvailable, props.installAvailable, props.onImportRequested],
	);

	useBodyScrollLock(props.isOpen, { disableTouchAction: false });

	React.useEffect(() => {
		if (props.isOpen) return;
		setActiveSection(null);
	}, [props.isOpen]);

	React.useEffect(() => {
		if (props.installAvailable || activeSection !== 'install') return;
		setActiveSection(null);
	}, [activeSection, props.installAvailable]);

	/**
	 * Escape closes one layer at a time: an open section first, then the modal itself.
	 *
	 * This genuinely did nothing before. The dialog announces itself as `role="dialog"
	 * aria-modal="true"`, which is a promise that Escape dismisses it, and there was no key
	 * handler anywhere in the file — so the only way out was clicking the backdrop or finding the
	 * small × . Keyboard users had to tab for it; anyone expecting the universal gesture just
	 * pressed a dead key.
	 *
	 * Closing the section before the whole modal is what makes it feel right. Escaping out of a
	 * sub-page straight to the note grid loses your place for no reason, and the back button
	 * inside a section already works this way, so the two now agree.
	 *
	 * Window-level listener rather than an onKeyDown on the dialog, matching
	 * NoteColorPickerModal and friends: focus may be sitting on any control inside, or on nothing
	 * at all if the last click landed on a non-focusable element.
	 */
	React.useEffect(() => {
		if (!props.isOpen || typeof window === 'undefined') return;
		const onKeyDown = (event: KeyboardEvent): void => {
			if (event.key !== 'Escape') return;
			if (activeSection) {
				setActiveSection(null);
				return;
			}
			props.onClose();
		};
		window.addEventListener('keydown', onKeyDown);
		return () => window.removeEventListener('keydown', onKeyDown);
	}, [props.isOpen, props.onClose, activeSection]);

	// Only a press that starts and ends beside the window closes it (core/backdropDismiss.ts).
	const backdrop = useBackdropDismiss(props.onClose);

	if (!props.isOpen) return null;

	return (
		<div className={styles.overlay} role="presentation" {...backdrop}>
			<section
				className={styles.modal}
				role="dialog"
				aria-modal="true"
				aria-label={props.t('prefs.title')}
				onClick={(event) => event.stopPropagation()}
			>
				<header className={styles.header}>
					<h2 className={styles.title}>{props.t('prefs.title')}</h2>
					<button type="button" className={styles.iconButton} onClick={props.onCloseDirect ?? props.onClose} aria-label={props.t('common.close')}>
						✕
					</button>
				</header>

				<div className={styles.sections}>
					{visibleSections.map((section) => {
						return (
							<button
								key={section.id}
								type="button"
								className={styles.sectionButton}
								onClick={() => {
									if (section.id === 'user') {
										props.onOpenUser?.();
										return;
									}
									if (section.id === 'appearance') {
										props.onOpenAppearance?.();
										return;
									}
									setActiveSection(section.id);
								}}
							>
								{props.t(section.labelKey)}
							</button>
						);
					})}
				</div>

				<footer className={styles.footer}>
					<button type="button" className={styles.footerButton} onClick={props.onClose}>
						{props.t('common.close')}
					</button>
					{props.showUserManagement ? (
						<button
							type="button"
							className={styles.footerButton}
							onClick={props.onUserManagement}
							disabled={props.userManagementDisabled}
						>
							{props.t('prefs.userManagement')}
						</button>
					) : null}
					{props.showSendInvite ? (
						<button type="button" className={styles.footerButton} onClick={props.onSendInvite}>
							{props.t('prefs.sendInvite')}
						</button>
					) : null}
					<button type="button" className={styles.footerButton} onClick={props.onSignOut}>
						{props.t('prefs.signOut')}
					</button>
				</footer>
			</section>

			{activeSection ? (
				<SectionModal
					section={activeSection}
					authUserId={props.authUserId}
					encryptedWorkspaceIds={props.encryptedWorkspaceIds}
					recoveryOutOfDate={props.recoveryOutOfDate}
					unsignedRemoval={props.unsignedRemoval}
					superseded={props.superseded}
					onSetUpThisDevice={props.onSetUpThisDevice}
					onTypeNewPhrase={props.onTypeNewPhrase}
					encryptedWorkspaceNames={props.encryptedWorkspaceNames}
					onFindOldPhrase={props.onFindOldPhrase}
					activeWorkspaceId={props.activeWorkspaceId}
					isGlobalAdmin={props.isGlobalAdmin === true}
					onClose={() => setActiveSection(null)}
					onCloseAll={props.onCloseDirect ?? props.onClose}
					t={props.t}
					isLightTheme={props.isLightTheme !== false}
					quickDeleteChecklist={props.quickDeleteChecklist}
					onQuickDeleteChecklistChange={props.onQuickDeleteChecklistChange}
					showMarkdownToggle={props.showMarkdownToggle}
					onShowMarkdownToggleChange={props.onShowMarkdownToggleChange}
					editorToolbarMode={props.editorToolbarMode}
					onEditorToolbarModeChange={props.onEditorToolbarModeChange}
					noteCardCheckboxInteractions={props.noteCardCheckboxInteractions}
					onNoteCardCheckboxInteractionsChange={props.onNoteCardCheckboxInteractionsChange}
					noteCardLinkInteractions={props.noteCardLinkInteractions}
					onNoteCardLinkInteractionsChange={props.onNoteCardLinkInteractionsChange}
					noteCardCompletedInteractions={props.noteCardCompletedInteractions}
					onNoteCardCompletedInteractionsChange={props.onNoteCardCompletedInteractionsChange}
					deleteAfterDays={props.deleteAfterDays}
					onDeleteAfterDaysChange={props.onDeleteAfterDaysChange}
					installAvailable={props.installAvailable}
					installMethod={props.installMethod}
					installBusy={props.installBusy}
					onInstallApp={props.onInstallApp}
					connectionState={props.connectionState ?? 'connecting'}
					deviceId={props.deviceId ?? ''}
					isSupporter={props.isSupporter}
					supporterShowPublic={props.supporterShowPublic}
					onSupporterVisibilityChange={props.onSupporterVisibilityChange}
					onInboxCleared={props.onInboxCleared}
					onImportRequested={props.onImportRequested}
				/>
			) : null}
		</div>
	);
}
