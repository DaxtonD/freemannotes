import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faShareNodes, faXmark } from '@fortawesome/free-solid-svg-icons';
import type { SidebarView } from '../../core/overlayHistory';
import { getWorkspaceDisplayName, isPersonalWorkspace } from '../../core/workspaceDisplay';
import type { SidebarWorkspaceListItem } from '../../core/workspaceListMapping';
import { canManageWorkspace, getWorkspaceRoleLabelKey } from '../../core/workspaceRoles';
import { OverflowMarqueeText } from '../shared/OverflowMarqueeText';
import { WorkspaceEncryptionIcon } from '../Workspaces/WorkspaceEncryptionIcon';
import { truncateUiName } from './sidebarHelpers';

type SetState<T> = React.Dispatch<React.SetStateAction<T>>;

/** One workspace in Bubble view's colour legend. */
type BubbleWorkspaceLegendEntry = {
	id: string;
	name: string;
	style: React.CSSProperties;
};

/**
 * Every prop keeps the exact name it had as a variable in App.tsx, and App passes each one as
 * `name={name}`. That is deliberate: a dozen of these share a type (four booleans, a handful of
 * string-or-null ids, several setters), so the type checker would happily accept two of them
 * swapped, and a swap throws nothing. Same name on both sides leaves nothing to swap.
 */
export type SidebarWorkspacesMenuProps = {
	t: (key: string) => string;
	/** Whether the Workspaces group is expanded. The menu stays mounted while it is folded away. */
	isOpen: boolean;
	/** App keeps this ref: it moves focus out of the menu before folding it. */
	workspaceMenuRef: React.RefObject<HTMLDivElement | null>;
	sidebarUsesBubbleSummaryMenus: boolean;
	sidebarWorkspacesBusy: boolean;
	sidebarWorkspacesError: string | null;
	sidebarWorkspacesSorted: readonly SidebarWorkspaceListItem[];
	bubbleWorkspaceLegend: readonly BubbleWorkspaceLegendEntry[];
	bubbleColorPickerWorkspaceId: string | null;
	setBubbleColorPickerWorkspaceId: SetState<string | null>;
	setBubbleColorPickerAnchorRect: SetState<DOMRect | null>;
	authWorkspaceId: string | null;
	authUserId: string | null;
	isMobileViewport: boolean;
	isMobileSidebarOpen: boolean;
	sidebarView: SidebarView;
	setSidebarView: SetState<SidebarView>;
	filterSidebarView: SidebarView;
	sidebarGroupsOpen: Record<string, boolean>;
	setSidebarGroupsOpen: SetState<Record<string, boolean>>;
	sharedFolderNames: readonly string[];
	activeSharedFolder: string | null;
	setActiveSharedFolder: SetState<string | null>;
	setPendingSharedFolderReveal: SetState<{ workspaceId: string; folderName: string | null } | null>;
	closeWorkspaceSidebarGroup: () => void;
	closeMobileSidebar: () => void;
	openWorkspaceSwitcher: (opts?: { replaceTop?: boolean }) => void;
	openSendInviteForWorkspace: (workspace: SidebarWorkspaceListItem) => void;
	activateWorkspaceFromSidebar: (workspaceId: string, options?: { activeSharedFolder?: string | null }) => Promise<void>;
	persistSharedWorkspaceSelection: (workspaceId: string, folderName: string | null) => Promise<void>;
};

/**
 * The sidebar's workspace list: the rows, Manage, the share button, Shared With Me's folders, the
 * card that says who owns a workspace someone shared with you, and Bubble view's colour legend.
 *
 * Moved out of App.tsx with its markup unchanged. The owner card's state came with it, because
 * nothing outside this list ever read it. App's only use was closing the card when the sidebar
 * hid, and that is now handled here (see the last effect below).
 */
export function SidebarWorkspacesMenu(props: SidebarWorkspacesMenuProps): React.JSX.Element {
	const {
		t,
		isOpen,
		workspaceMenuRef,
		sidebarUsesBubbleSummaryMenus,
		sidebarWorkspacesBusy,
		sidebarWorkspacesError,
		sidebarWorkspacesSorted,
		bubbleWorkspaceLegend,
		bubbleColorPickerWorkspaceId,
		setBubbleColorPickerWorkspaceId,
		setBubbleColorPickerAnchorRect,
		authWorkspaceId,
		authUserId,
		isMobileViewport,
		isMobileSidebarOpen,
		sidebarView,
		setSidebarView,
		filterSidebarView,
		sidebarGroupsOpen,
		setSidebarGroupsOpen,
		sharedFolderNames,
		activeSharedFolder,
		setActiveSharedFolder,
		setPendingSharedFolderReveal,
		closeWorkspaceSidebarGroup,
		closeMobileSidebar,
		openWorkspaceSwitcher,
		openSendInviteForWorkspace,
		activateWorkspaceFromSidebar,
		persistSharedWorkspaceSelection,
	} = props;

	// Inline owner overlay shown when clicking an owner avatar chip in the workspace sidebar.
	const [wsOwnerPopup, setWsOwnerPopup] = React.useState<{ workspaceId: string } | null>(null);
	const [wsOwnerPopupClosing, setWsOwnerPopupClosing] = React.useState(false);
	const wsOwnerPopupCloseTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
	const closeOwnerPopup = React.useCallback(() => {
		// Keep the row mounted long enough for the close animation to play before
		// removing the inline owner overlay from the sidebar.
		if (wsOwnerPopupCloseTimer.current !== null) {
			clearTimeout(wsOwnerPopupCloseTimer.current);
			wsOwnerPopupCloseTimer.current = null;
		}
		setWsOwnerPopupClosing(true);
		wsOwnerPopupCloseTimer.current = setTimeout(() => {
			setWsOwnerPopup(null);
			setWsOwnerPopupClosing(false);
			wsOwnerPopupCloseTimer.current = null;
		}, 210);
	}, []);
	React.useEffect(() => {
		return () => {
			if (wsOwnerPopupCloseTimer.current !== null) {
				clearTimeout(wsOwnerPopupCloseTimer.current);
			}
		};
	}, []);
	React.useEffect(() => {
		if (!wsOwnerPopup) return;
		const handlePointerDown = (event: PointerEvent) => {
			const target = event.target;
			if (!(target instanceof Element)) return;
			if (target.closest('.sidebar-workspace-owner-inline-overlay')) return;
			if (target.closest('.sidebar-workspace-owner-avatar')) return;
			closeOwnerPopup();
		};
		document.addEventListener('pointerdown', handlePointerDown, true);
		return () => {
			document.removeEventListener('pointerdown', handlePointerDown, true);
		};
	}, [closeOwnerPopup, wsOwnerPopup]);
	// App used to close the card whenever the sidebar hid, from either side. On desktop a
	// collapsed sidebar no longer renders this menu at all, so the card goes with it and there is
	// nothing left to close. On a phone the drawer only slides off screen and this stays mounted,
	// so that half of the old check lives on here, unchanged.
	React.useEffect(() => {
		if (!wsOwnerPopup) return;
		if (isMobileViewport && !isMobileSidebarOpen) {
			closeOwnerPopup();
		}
	}, [closeOwnerPopup, isMobileSidebarOpen, isMobileViewport, wsOwnerPopup]);

	return (
		<div className={`sidebar-submenu-shell${isOpen ? ' is-open' : ''}`}>
			<div ref={workspaceMenuRef} className="sidebar-submenu sidebar-workspace-menu" aria-label={sidebarUsesBubbleSummaryMenus ? 'Workspaces' : t('workspace.listAria')} aria-hidden={!isOpen}>
			{sidebarUsesBubbleSummaryMenus ? (
				<>
					<div className="sidebar-workspace-muted sidebar-submenu-muted sidebar-workspace-legend-summary" style={{ ['--sidebar-item-index' as const]: 0 }}>
							Workspaces
					</div>
					{sidebarWorkspacesBusy ? (
							<div className="sidebar-workspace-muted sidebar-submenu-muted" style={{ ['--sidebar-item-index' as const]: 1 }}>{t('common.loading')}</div>
					) : null}
					{sidebarWorkspacesError ? (
							<div className="sidebar-workspace-muted sidebar-submenu-muted" style={{ ['--sidebar-item-index' as const]: 2 }}>{sidebarWorkspacesError}</div>
					) : null}
					{bubbleWorkspaceLegend.length === 0 && !sidebarWorkspacesBusy ? (
							<div className="sidebar-workspace-muted sidebar-submenu-muted" style={{ ['--sidebar-item-index' as const]: 3 }}>{t('workspace.none')}</div>
					) : null}
					{bubbleWorkspaceLegend.map((workspace, index) => (
							<div
							key={workspace.id}
							className="sidebar-workspace-legend-item"
							style={{ ['--sidebar-item-index' as const]: index + 4 } as React.CSSProperties}
						>
							<button
								type="button"
								className={`sidebar-workspace-legend-swatch-btn${bubbleColorPickerWorkspaceId === workspace.id ? ' is-active' : ''}`}
								style={workspace.style}
								aria-label={`Change color for ${workspace.name}`}
								onClick={(e) => {
									e.stopPropagation();
									if (bubbleColorPickerWorkspaceId === workspace.id) {
										setBubbleColorPickerWorkspaceId(null);
										setBubbleColorPickerAnchorRect(null);
									} else {
										setBubbleColorPickerWorkspaceId(workspace.id);
										setBubbleColorPickerAnchorRect(e.currentTarget.getBoundingClientRect());
									}
								}}
							/>
							<OverflowMarqueeText
								value={workspace.name}
								viewportClassName="sidebar-overflow-label-viewport"
								trackClassName="sidebar-workspace-legend-label sidebar-overflow-label"
							/>
							</div>
					))}
				</>
			) : (
				<>
				<button
				type="button"
				className="sidebar-workspace-manage sidebar-workspace-manage-top sidebar-submenu-action"
				onClick={() => {
					closeWorkspaceSidebarGroup();
					openWorkspaceSwitcher({ replaceTop: isMobileViewport && isMobileSidebarOpen });
				}}
				style={{ ['--sidebar-item-index' as const]: 0 }}
			>
				{t('workspace.manage')}
			</button>
			{sidebarWorkspacesError ? (
					<div className="sidebar-workspace-muted sidebar-submenu-muted" style={{ ['--sidebar-item-index' as const]: 1 }}>{sidebarWorkspacesError}</div>
			) : null}
			{sidebarWorkspacesSorted.length === 0 && !sidebarWorkspacesBusy ? (
					<div className="sidebar-workspace-muted sidebar-submenu-muted" style={{ ['--sidebar-item-index' as const]: 2 }}>{t('workspace.none')}</div>
			) : null}
			{sidebarWorkspacesSorted.map((ws, index) => {
				const workspaceDisplayName = getWorkspaceDisplayName(ws, t);
				const isActive = Boolean(authWorkspaceId && ws.id === authWorkspaceId);
				const canShareWorkspace = canManageWorkspace(ws.role) && ws.systemKind !== 'SHARED_WITH_ME' && !isPersonalWorkspace(ws);
				const sharedFolderGroupId = `workspace-folders:${ws.id}`;
				const hasSharedFolders = ws.systemKind === 'SHARED_WITH_ME' && sharedFolderNames.length > 0;
				const showSharedFolders = hasSharedFolders && Boolean(sidebarGroupsOpen[sharedFolderGroupId]);
				const itemIndex = (sidebarWorkspacesError ? 2 : 0) + index;
				// Show owner avatar for any workspace the current user does not own
				// so they can always see whose workspace they are in.
				const showOwnerAvatar = ws.systemKind !== 'SHARED_WITH_ME' && ws.ownerUserId !== authUserId && ws.ownerUserId != null;
				const ownerDisplayName = ws.ownerName?.trim() || ws.ownerEmail?.trim() || null;
				const isOwnerOverlayOpen = wsOwnerPopup?.workspaceId === ws.id;
				const ownerInitials = ws.ownerName
					? ws.ownerName.trim().split(/\s+/).map((n) => n[0]).join('').toUpperCase().slice(0, 2)
					: (ws.ownerUserId ? '?' : '');
				return (
					<div key={ws.id} className="sidebar-workspace-group">
						<div className={`sidebar-workspace-row${canShareWorkspace ? ' has-share-action' : ''}${showOwnerAvatar ? ' has-owner-avatar' : ''}${(canShareWorkspace || showOwnerAvatar) ? ' has-inline-summary' : ''}${isOwnerOverlayOpen ? ' is-owner-overlay-open' : ''}`}>
							{hasSharedFolders ? (
								<button
									type="button"
									className="sidebar-workspace-disclosure-toggle"
									onClick={(event) => {
										event.stopPropagation();
										setSidebarGroupsOpen((prev) => ({
											...prev,
											[sharedFolderGroupId]: !Boolean(prev[sharedFolderGroupId]),
										}));
									}}
									aria-label={workspaceDisplayName}
									aria-expanded={showSharedFolders}
								>
									<span className={`sidebar-disclosure-icon${showSharedFolders ? ' is-open' : ''}`} aria-hidden="true" />
								</button>
							) : (
								<span className="sidebar-workspace-disclosure-placeholder" aria-hidden="true" />
							)}
							<button
								type="button"
								className={`sidebar-workspace-item sidebar-submenu-item${isActive ? ' is-active' : ''}`}
								onClick={() => {
									if (ws.systemKind === 'SHARED_WITH_ME') {
										setActiveSharedFolder(null);
										setSidebarView('notes');
									}
									if (hasSharedFolders) {
										setSidebarGroupsOpen((prev) => ({ ...prev, [sharedFolderGroupId]: true }));
									}
									if (ws.id !== authWorkspaceId) {
										setSidebarView('notes');
										void activateWorkspaceFromSidebar(ws.id, { activeSharedFolder: null });
									} else if (sidebarView === 'trash' || sidebarView === 'archive' || sidebarView === 'images' || sidebarView === 'documents') {
										setActiveSharedFolder(null);
										setSidebarView('notes');
										if (isMobileViewport) closeMobileSidebar();
									} else if (ws.systemKind === 'SHARED_WITH_ME') {
										void persistSharedWorkspaceSelection(ws.id, null);
									} else if (isMobileViewport) {
										closeMobileSidebar();
									}
								}}
								title={workspaceDisplayName}
								style={{ ['--sidebar-item-index' as const]: itemIndex }}
							>
								{/* Encrypted or not (board 17). Shared With Me is neither: its space stays, empty. */}
								<WorkspaceEncryptionIcon
									encrypted={ws.systemKind === 'SHARED_WITH_ME' ? null : ws.encrypted === true}
									label={ws.systemKind === 'SHARED_WITH_ME' ? undefined : t(ws.encrypted === true ? 'workspace.encrypted' : 'workspace.notEncrypted')}
									size={16}
								/>
								<OverflowMarqueeText
									value={workspaceDisplayName}
									viewportClassName="sidebar-overflow-label-viewport"
									trackClassName="sidebar-submenu-item-label sidebar-overflow-label"
								/>
							</button>
							{canShareWorkspace || showOwnerAvatar ? (
								<div className="sidebar-workspace-row-summary">
									{canShareWorkspace ? (
										<button
											type="button"
											className="sidebar-workspace-share"
											onClick={(event) => {
												event.stopPropagation();
												openSendInviteForWorkspace(ws);
											}}
											aria-label={t('invite.sidebarShareAria')}
											title={t('invite.sidebarShareAria')}
											style={{ ['--sidebar-item-index' as const]: itemIndex }}
										>
											<FontAwesomeIcon icon={faShareNodes} aria-hidden="true" />
										</button>
									) : null}
									{showOwnerAvatar ? (
										<button
											type="button"
											className="sidebar-workspace-owner-avatar"
											title={ownerDisplayName ?? undefined}
											aria-label={ownerDisplayName ? `${t('workspace.ownedBy')} ${ownerDisplayName}` : t('workspace.ownedByUnknown')}
											onClick={(e) => {
												e.stopPropagation();
												setWsOwnerPopupClosing(false);
												setWsOwnerPopup({ workspaceId: ws.id });
											}}
										>
											{ws.ownerProfileImage ? (
												<img
													src={ws.ownerProfileImage}
													alt=""
													className="sidebar-workspace-owner-img"
												/>
											) : (
												<span className="sidebar-workspace-owner-initials" aria-hidden="true">{ownerInitials}</span>
											)}
										</button>
									) : null}
								</div>
							) : null}
									{showOwnerAvatar && isOwnerOverlayOpen ? (
										<div
											className={`sidebar-workspace-owner-inline-overlay${wsOwnerPopupClosing ? ' is-closing' : ''}`}
											onClick={(event) => event.stopPropagation()}
										>
											<div className="sidebar-workspace-owner-inline-avatar-shell" aria-hidden="true">
												{ws.ownerProfileImage ? (
													<img src={ws.ownerProfileImage} alt="" className="sidebar-workspace-owner-inline-avatar" />
												) : (
													<div className="sidebar-workspace-owner-inline-avatar-initials">{ownerInitials}</div>
												)}
											</div>
											<div className="sidebar-workspace-owner-inline-copy">
												<span className="sidebar-workspace-owner-inline-name">{ownerDisplayName ?? t('workspace.ownedByUnknown')}</span>
												<span className="sidebar-workspace-owner-inline-role">({t(getWorkspaceRoleLabelKey('OWNER'))})</span>
											</div>
											<button
												type="button"
												className="sidebar-workspace-owner-inline-close"
												onClick={(event) => {
													event.stopPropagation();
													closeOwnerPopup();
												}}
												aria-label={t('common.close')}
												title={t('common.close')}
											>
												<FontAwesomeIcon icon={faXmark} aria-hidden="true" />
											</button>
										</div>
									) : null}
						</div>
						{showSharedFolders ? (
							<div className="sidebar-nested-submenu-shell is-open">
								<div className="sidebar-nested-submenu sidebar-workspace-folders" aria-hidden="false">
									{sharedFolderNames.length === 0 ? (
										<div className="sidebar-submenu-muted sidebar-workspace-folder-muted">{t('share.noSharedFolders')}</div>
									) : sharedFolderNames.map((folderName, folderIndex) => (
										<button
											key={`${ws.id}:${folderName}`}
											type="button"
											className={`sidebar-submenu-item sidebar-workspace-folder${activeSharedFolder === folderName ? ' is-active' : ''}`}
											onClick={() => {
												setSidebarView(filterSidebarView);
												if (ws.id !== authWorkspaceId) {
													setPendingSharedFolderReveal({ workspaceId: ws.id, folderName });
													void activateWorkspaceFromSidebar(ws.id, { activeSharedFolder: folderName });
												} else {
													setActiveSharedFolder(folderName);
													void persistSharedWorkspaceSelection(ws.id, folderName);
												}
												if (isMobileViewport) closeMobileSidebar();
											}}
											style={{ ['--sidebar-item-index' as const]: folderIndex }}
										>
											<span className="sidebar-submenu-item-label">{truncateUiName(folderName, 44)}</span>
										</button>
									))}
								</div>
							</div>
						) : null}
					</div>
				);
			})}
				</>
			)}
			</div>
		</div>
	);
}
