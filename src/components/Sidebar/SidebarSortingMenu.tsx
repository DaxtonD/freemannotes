import React from 'react';
import type { SidebarView } from '../../core/overlayHistory';
import type { NoteGroupingMode, NoteSortMode, SortDirection } from '../../utilities/getVisibleNotes';
import {
	type SidebarFilterReminderMode,
	type SidebarFilterSortMode,
	type ToggleableSortMode,
	getSortDirectionMarker,
	isToggleableSortMode,
} from './sidebarHelpers';

type SetState<T> = React.Dispatch<React.SetStateAction<T>>;

/** One row in a sidebar submenu. App builds these lists; this file only draws them. */
export type SidebarSubmenuNode = {
	id: string;
	label: string;
	kind: 'item' | 'heading' | 'muted' | 'action';
	color?: string | null;
	avatar?: string | null;
};

/** A nested group inside a submenu, with its own disclosure toggle. */
export type SidebarSubmenuToggle = {
	id: string;
	label: string;
	items: SidebarSubmenuNode[];
};

/**
 * Every prop keeps the exact name it had as a variable in App.tsx, and App passes each one as
 * `name={name}`. Most of these are setters and "what's active" values of overlapping types, which
 * the type checker would accept swapped; the same name on both sides leaves nothing to swap. See
 * SidebarWorkspacesMenu for the same rule.
 */
export type SidebarSortingMenuProps = {
	t: (key: string) => string;
	/** Whether the Sort group is expanded. The menu stays mounted while it is folded away. */
	isOpen: boolean;
	sortingPrimaryItems: readonly SidebarSubmenuNode[];
	sortingNestedGroups: readonly SidebarSubmenuToggle[];
	activeSortMode: NoteSortMode;
	setActiveSortMode: SetState<NoteSortMode>;
	sortDirectionByMode: Record<ToggleableSortMode, SortDirection>;
	setSortDirectionByMode: SetState<Record<ToggleableSortMode, SortDirection>>;
	activeSidebarFilterItem: SidebarFilterReminderMode | SidebarFilterSortMode | null;
	activeSortGrouping: NoteGroupingMode;
	setActiveSortGrouping: SetState<NoteGroupingMode>;
	sidebarGroupsOpen: Record<string, boolean>;
	setSidebarGroupsOpen: SetState<Record<string, boolean>>;
	setSidebarView: SetState<SidebarView>;
	filterSidebarView: SidebarView;
	isMobileViewport: boolean;
	closeMobileSidebar: () => void;
	clearSidebarSortMode: () => void;
	clearSidebarFilters: () => void;
	clearSidebarGrouping: () => void;
	applySidebarFilterSelection: (mode: SidebarFilterReminderMode | SidebarFilterSortMode) => void;
};

/**
 * The sidebar's Sort menu: the three sort orders (a second press on the active one flips its
 * direction), Clear sort, and the two nested groups, quick filters and group-by. Moved out of
 * App.tsx unchanged; the state all stays in App, which reads it to sort the grid and to draw the
 * chips over it.
 */
export function SidebarSortingMenu({
	t,
	isOpen,
	sortingPrimaryItems,
	sortingNestedGroups,
	activeSortMode,
	setActiveSortMode,
	sortDirectionByMode,
	setSortDirectionByMode,
	activeSidebarFilterItem,
	activeSortGrouping,
	setActiveSortGrouping,
	sidebarGroupsOpen,
	setSidebarGroupsOpen,
	setSidebarView,
	filterSidebarView,
	isMobileViewport,
	closeMobileSidebar,
	clearSidebarSortMode,
	clearSidebarFilters,
	clearSidebarGrouping,
	applySidebarFilterSelection,
}: SidebarSortingMenuProps): React.JSX.Element {
	return (
		<div className={`sidebar-submenu-shell${isOpen ? ' is-open' : ''}`}>
			<div className="sidebar-submenu" aria-hidden={!isOpen}>
				{sortingPrimaryItems.map((item, index) => {
					const isActive = activeSortMode === item.id;
					// Kept as the narrowed id rather than a boolean, so the direction table can be
					// indexed by it without TypeScript losing track of which modes have a direction.
					const toggleableMode = isToggleableSortMode(item.id) ? item.id : null;
					const isToggleable = toggleableMode !== null;
					const displayLabel = isToggleable
						? `${item.label}`
						: item.label;
					return (
						<button
							key={item.id}
							type="button"
							className={`sidebar-submenu-item${isActive ? ' is-active' : ''}`}
							onClick={() => {
								setSidebarView(filterSidebarView);
								if (toggleableMode && isActive) {
									// Second tap on an active sortable field flips direction.
									setSortDirectionByMode((current) => ({
										...current,
										[toggleableMode]: current[toggleableMode] === 'asc' ? 'desc' : 'asc',
									}));
								} else {
									setActiveSortMode(item.id as NoteSortMode);
								}
								if (isMobileViewport) closeMobileSidebar();
							}}
							style={{ ['--sidebar-item-index' as const]: index }}
						>
							<span className="sidebar-submenu-item-label">{displayLabel}</span>
							{toggleableMode ? <span className="sidebar-sort-direction">{getSortDirectionMarker(sortDirectionByMode[toggleableMode])}</span> : null}
						</button>
					);
				})}
				<button
					type="button"
					className="sidebar-submenu-action"
					onClick={() => {
						setSidebarView(filterSidebarView);
						clearSidebarSortMode();
						if (isMobileViewport) closeMobileSidebar();
					}}
					style={{ ['--sidebar-item-index' as const]: sortingPrimaryItems.length }}
				>
					{t('app.sidebarClearSort')}
				</button>
				{sortingNestedGroups.map((group, groupIndex) => {
					const nestedOpen = Boolean(sidebarGroupsOpen[group.id]);
					const baseIndex = sortingPrimaryItems.length + 1 + groupIndex;
					return (
						<div key={group.id} className="sidebar-nested-group">
							<button
								type="button"
								className={`sidebar-submenu-toggle${nestedOpen ? ' is-open' : ''}`}
								onClick={() => setSidebarGroupsOpen((prev) => ({ ...prev, [group.id]: !Boolean(prev[group.id]) }))}
								aria-expanded={nestedOpen}
								style={{ ['--sidebar-item-index' as const]: baseIndex }}
							>
								<span className="sidebar-submenu-toggle-icon" aria-hidden="true" />
								<span className="sidebar-submenu-toggle-label">{group.label}</span>
							</button>
							<div className={`sidebar-nested-submenu-shell${nestedOpen ? ' is-open' : ''}`}>
								<div className="sidebar-nested-submenu" aria-hidden={!nestedOpen}>
									{group.items.map((item, itemIndex) => {
										const isActive = item.id === 'past-due' || item.id === 'due-soon' || item.id === 'least-accessed' || item.id === 'most-edited'
											? activeSidebarFilterItem === item.id
											: item.id === 'by-week'
												? activeSortGrouping === 'week'
												: item.id === 'by-month'
													? activeSortGrouping === 'month'
													: false;
										const className = `${item.kind === 'action' ? 'sidebar-submenu-action' : 'sidebar-submenu-item'}${isActive ? ' is-active' : ''}`;
										return (
											<button
												key={item.id}
												type="button"
												className={className}
												onClick={() => {
													setSidebarView(filterSidebarView);
													if (item.id === 'clear-filters') {
														clearSidebarFilters();
													} else if (item.id === 'past-due' || item.id === 'due-soon') {
														applySidebarFilterSelection(item.id as SidebarFilterReminderMode);
													} else if (item.id === 'least-accessed' || item.id === 'most-edited') {
														applySidebarFilterSelection(item.id as SidebarFilterSortMode);
													} else if (item.id === 'by-week' || item.id === 'by-month') {
														setActiveSortGrouping(item.id === 'by-week' ? 'week' : 'month');
													} else if (item.id === 'clear-grouping') {
														clearSidebarGrouping();
													}
													if (isMobileViewport) closeMobileSidebar();
												}}
												style={{ ['--sidebar-item-index' as const]: itemIndex }}
											>
												{item.label}
											</button>
										);
									})}
								</div>
							</div>
						</div>
					);
				})}
			</div>
		</div>
	);
}
