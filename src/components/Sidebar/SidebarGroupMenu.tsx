import React from 'react';
import type { SidebarView } from '../../core/overlayHistory';
import type { CollectionTreeNode } from '../../services/collectionService';
import type { ReminderFilterMode } from '../../utilities/getVisibleNotes';
import type { NoteGridCollaboratorFilter } from '../NoteGrid/NoteGrid';
import { OverflowMarqueeText } from '../shared/OverflowMarqueeText';
import type { SidebarSubmenuNode } from './SidebarSortingMenu';
import { type SidebarCollaboratorEntry, getSidebarCollaboratorInitial, truncateUiName } from './sidebarHelpers';

type SetState<T> = React.Dispatch<React.SetStateAction<T>>;

/**
 * The sidebar's group menus: Collections, Labels, Reminders and Collaborators. One block of
 * markup draws all four and switches on which group it is in, so it takes the sidebar `entry`
 * itself and the body still reads `entry.id` exactly as it did inline.
 *
 * Carved out of App.tsx (carve #11). Markup only: every filter, the collection tree and both
 * "Manage" modals stay in App, which needs them to filter the grid and draw the chips over it.
 * App also still decides whether a group has a menu at all (the condition around this).
 *
 * Every prop keeps the exact name it had as a variable in App.tsx, and App passes each one as
 * `name={name}`. Three of them are "what's active" values for three different kinds of filter,
 * with setters beside them, which the type checker would accept swapped; the same name on both
 * sides leaves nothing to swap. See SidebarWorkspacesMenu and SidebarSortingMenu for the rule.
 *
 * Exercised by e2e/sidebar-group-menus.spec.ts.
 */
export type SidebarGroupMenuProps = {
	t: (key: string) => string;
	/** The sidebar entry this menu belongs to: 'collections', 'labels', 'reminders' or 'collaborators'. */
	entry: { id: string };
	/** Whether the group is expanded. The menu stays mounted while it is folded away. */
	isOpen: boolean;
	groupContent: readonly SidebarSubmenuNode[];
	sidebarUsesBubbleSummaryMenus: boolean;
	openCollectionManagementModal: () => void;
	setActiveSharedFolder: SetState<string | null>;
	setSidebarView: SetState<SidebarView>;
	filterSidebarView: SidebarView;
	isMobileViewport: boolean;
	closeMobileSidebar: () => void;
	openLabelManagementModal: () => void;
	collectionTree: readonly CollectionTreeNode[];
	/** App's own renderer for the collection tree; it reads a lot of App state, so it stays there. */
	renderCollectionSidebarNodes: (nodes: readonly CollectionTreeNode[], depth?: number) => React.ReactNode[];
	activeLabelIds: readonly string[];
	activeReminderFilter: ReminderFilterMode;
	noteGridCollaboratorFilter: NoteGridCollaboratorFilter | null;
	workspaceCollaborators: readonly SidebarCollaboratorEntry[];
	setNoteGridCollaboratorFilter: SetState<NoteGridCollaboratorFilter | null>;
	setActiveLabelIds: SetState<string[]>;
	applyReminderSidebarFilter: (mode: ReminderFilterMode) => void;
	clearReminderSidebarFilter: () => void;
};

export function SidebarGroupMenu({
	t,
	entry,
	isOpen,
	groupContent,
	sidebarUsesBubbleSummaryMenus,
	openCollectionManagementModal,
	setActiveSharedFolder,
	setSidebarView,
	filterSidebarView,
	isMobileViewport,
	closeMobileSidebar,
	openLabelManagementModal,
	collectionTree,
	renderCollectionSidebarNodes,
	activeLabelIds,
	activeReminderFilter,
	noteGridCollaboratorFilter,
	workspaceCollaborators,
	setNoteGridCollaboratorFilter,
	setActiveLabelIds,
	applyReminderSidebarFilter,
	clearReminderSidebarFilter,
}: SidebarGroupMenuProps) {
	return (
		<div className={`sidebar-submenu-shell${isOpen ? ' is-open' : ''}`}>
			<div className={`sidebar-submenu${entry.id === 'collections' ? ' sidebar-collections-menu' : ''}${entry.id === 'labels' ? ' sidebar-labels-menu' : ''}`} aria-hidden={!isOpen}>
				{entry.id === 'collections' ? (
						sidebarUsesBubbleSummaryMenus ? (
						<div className="sidebar-submenu-muted">All Collections</div>
					) : (
					// Sticky top action for collections — mirrors the workspace dropdown
					// so "Manage Collections" is always reachable regardless of list length.
					<button
						type="button"
						className="sidebar-submenu-action sidebar-submenu-manage-top"
						onClick={() => {
							openCollectionManagementModal();
							setActiveSharedFolder(null);
								setSidebarView(filterSidebarView);
							if (isMobileViewport) closeMobileSidebar();
						}}
						style={{ ['--sidebar-item-index' as const]: 0 }}
					>
						{t('app.sidebarManageCollections')}
					</button>
					)
				) : null}
					{entry.id === 'labels' ? (
						<button
							type="button"
							className="sidebar-submenu-action sidebar-submenu-manage-top"
							onClick={() => {
								openLabelManagementModal();
								setSidebarView(filterSidebarView);
								if (isMobileViewport) closeMobileSidebar();
							}}
							style={{ ['--sidebar-item-index' as const]: 0 }}
						>
							{t('app.sidebarManageLabels')}
						</button>
					) : null}
					{entry.id === 'collections'
						? (sidebarUsesBubbleSummaryMenus
						? null
						: collectionTree.length > 0
						? renderCollectionSidebarNodes(collectionTree)
							: <div className="sidebar-submenu-muted">No collections yet.</div>)
					: groupContent.map((item, index) => {
						if (item.kind === 'heading') {
							return (
								<div key={item.id} className="sidebar-submenu-heading" style={{ ['--sidebar-item-index' as const]: index }}>
									{item.label}
								</div>
							);
						}
						if (item.kind === 'muted') {
							return (
								<div key={item.id} className="sidebar-submenu-muted" style={{ ['--sidebar-item-index' as const]: index }}>
									{item.label}
								</div>
							);
						}
						const isLabelsItemActive = entry.id === 'labels' && item.kind === 'item' && activeLabelIds.includes(item.id);
						const isReminderItemActive = entry.id === 'reminders' && item.kind === 'item' && activeReminderFilter === item.id;
						const isCollaboratorItemActive = entry.id === 'collaborators' && item.kind === 'item' && noteGridCollaboratorFilter?.key === item.id;
						const isCollaboratorRow = entry.id === 'collaborators' && item.kind === 'item';
						const className = `${item.kind === 'action' ? 'sidebar-submenu-action' : 'sidebar-submenu-item'}${isLabelsItemActive || isReminderItemActive || isCollaboratorItemActive ? ' is-active' : ''}${isCollaboratorRow ? ' sidebar-submenu-item--collaborator' : ''}`;
						return (
							<button
								key={item.id}
								type="button"
								className={className}
								onClick={() => {
									if (entry.id === 'collaborators' && item.kind === 'item') {
										const collaborator = workspaceCollaborators.find((entry) => entry.key === item.id);
										if (!collaborator) return;
										setSidebarView(filterSidebarView);
										setNoteGridCollaboratorFilter((current) => current?.key === collaborator.key ? null : {
											key: collaborator.key,
											userId: collaborator.userId,
											label: collaborator.label,
											email: collaborator.email,
											avatar: collaborator.avatar,
										});
										if (isMobileViewport) closeMobileSidebar();
										return;
									}
									if (entry.id === 'collaborators' && item.id === 'clear-collaborator-filter') {
										setSidebarView(filterSidebarView);
										setNoteGridCollaboratorFilter(null);
										if (isMobileViewport) closeMobileSidebar();
										return;
									}
									if (entry.id === 'labels' && item.kind === 'item') {
										setSidebarView(filterSidebarView);
										setActiveLabelIds((current) => current.includes(item.id) ? current.filter((entryId) => entryId !== item.id) : [...current, item.id]);
										if (isMobileViewport) closeMobileSidebar();
										return;
									}
									if (entry.id === 'reminders' && item.kind === 'item') {
										applyReminderSidebarFilter(item.id as ReminderFilterMode);
										return;
									}
									if (entry.id === 'reminders' && item.id === 'clear-reminders') {
										setSidebarView(filterSidebarView);
										clearReminderSidebarFilter();
										if (isMobileViewport) closeMobileSidebar();
									}
								}}
								style={{ ['--sidebar-item-index' as const]: index }}
							>
								<span className="sidebar-submenu-item-copy">
									{entry.id === 'labels' && item.kind === 'item' && item.color ? <span className="sidebar-submenu-color-pill" style={{ backgroundColor: item.color }} aria-hidden="true" /> : null}
									{entry.id === 'collaborators' && item.kind === 'item' ? (
										item.avatar ? (
											<img className="sidebar-collaborator-avatar" src={item.avatar} alt="" />
										) : (
											<span className="sidebar-collaborator-avatar-fallback" aria-hidden="true">{getSidebarCollaboratorInitial(item.label)}</span>
										)
									) : null}
									{(entry.id === 'labels' || entry.id === 'collaborators') && item.kind === 'item' ? (
										<OverflowMarqueeText
											value={item.label}
											viewportClassName="sidebar-overflow-label-viewport"
											trackClassName="sidebar-submenu-item-label sidebar-overflow-label"
										/>
									) : (
										<span className="sidebar-submenu-item-label" title={item.label}>{truncateUiName(item.label, 44)}</span>
									)}
								</span>
							</button>
						);
					})}
			</div>
		</div>
	);
}
