import type { NoteShareCollaboratorSnapshot } from '../../core/noteShareApi';
import type { NoteSortMode, ReminderFilterMode, SortDirection } from '../../utilities/getVisibleNotes';
import type { NoteGridCollaboratorFilter } from '../NoteGrid/NoteGrid';

// Small pure helpers for the sidebar: which sort and filter modes it offers, how collaborators
// are counted and labelled, how deep collection names indent, and the mobile drawer's geometry.
// Moved out of App.tsx unchanged; the sidebar itself is still drawn there for now.

export type SidebarCollaboratorEntry = NoteGridCollaboratorFilter & {
	noteCount: number;
};

export type ToggleableSortMode = Extract<NoteSortMode, 'date-created' | 'date-updated' | 'alphabetical'>;
export type SidebarFilterReminderMode = Extract<ReminderFilterMode, 'past-due' | 'due-soon'>;
export type SidebarFilterSortMode = Extract<NoteSortMode, 'least-accessed' | 'most-edited'>;

export const SIDEBAR_FILTER_REMINDER_MODES: readonly SidebarFilterReminderMode[] = ['past-due', 'due-soon'];
export const SIDEBAR_FILTER_SORT_MODES: readonly SidebarFilterSortMode[] = ['least-accessed', 'most-edited'];
export const SIDEBAR_COLLECTION_INDENT_CAP = 3;

export function isToggleableSortMode(value: string): value is ToggleableSortMode {
	return value === 'date-created' || value === 'date-updated' || value === 'alphabetical';
}

export function isSidebarFilterReminderMode(value: string): value is SidebarFilterReminderMode {
	return value === 'past-due' || value === 'due-soon';
}

export function isSidebarFilterSortMode(value: string): value is SidebarFilterSortMode {
	return value === 'least-accessed' || value === 'most-edited';
}

export function getSortDirectionMarker(direction: SortDirection): string {
	return direction === 'asc' ? '▲' : '▼';
}

export function truncateUiName(value: string, maxLength = 48): string {
	const normalized = String(value ?? '').trim();
	if (normalized.length <= maxLength) return normalized;
	return `${normalized.slice(0, Math.max(1, maxLength - 1)).trimEnd()}...`;
}

export function normalizeSidebarCollaboratorEmail(value: unknown): string {
	return String(value ?? '').trim().toLowerCase();
}

export function buildSidebarCollaboratorKey(args: { userId?: string | null; email?: string | null }): string {
	const userId = typeof args.userId === 'string' ? args.userId.trim() : '';
	if (userId) return `user:${userId}`;
	return `email:${normalizeSidebarCollaboratorEmail(args.email)}`;
}

export function getSidebarCollaboratorLabel(user: { id?: string | null; name?: string | null; email?: string | null } | null | undefined): string {
	return String(user?.name || user?.email || user?.id || '').trim();
}

export function getSidebarCollaboratorInitial(label: string): string {
	const trimmed = String(label || '').trim();
	return trimmed ? trimmed.slice(0, 1).toUpperCase() : '?';
}

export function buildWorkspaceCollaboratorEntries(snapshots: readonly (NoteShareCollaboratorSnapshot | null)[]): SidebarCollaboratorEntry[] {
	const collaboratorsByKey = new Map<string, SidebarCollaboratorEntry>();
	for (const snapshot of snapshots) {
		if (!snapshot) continue;
		const seenInSnapshot = new Set<string>();
		const upsert = (candidate: { id?: string | null; name?: string | null; email?: string | null; profileImage?: string | null } | null | undefined): void => {
			const label = getSidebarCollaboratorLabel(candidate);
			const email = String(candidate?.email || '').trim();
			const userId = typeof candidate?.id === 'string' ? candidate.id : null;
			if (!label && !email) return;
			const key = buildSidebarCollaboratorKey({ userId, email });
			if (seenInSnapshot.has(key)) return;
			seenInSnapshot.add(key);
			const existing = collaboratorsByKey.get(key);
			if (existing) {
				existing.noteCount += 1;
				if (!existing.avatar && candidate?.profileImage) existing.avatar = candidate.profileImage;
				if ((!existing.label || existing.label === existing.email) && label) existing.label = label;
				if (!existing.email && email) existing.email = email;
				return;
			}
			collaboratorsByKey.set(key, {
				key,
				userId,
				label: label || email,
				email,
				avatar: candidate?.profileImage ?? null,
				noteCount: 1,
			});
		};

		upsert(snapshot.sharedBy);
		for (const collaborator of snapshot.collaborators ?? []) {
			upsert({
				id: collaborator.userId,
				name: collaborator.user?.name,
				email: collaborator.user?.email,
				profileImage: collaborator.user?.profileImage,
			});
		}
	}
	return Array.from(collaboratorsByKey.values()).sort((left, right) => left.label.localeCompare(right.label));
}

export function getCompressedSidebarCollectionPrefix(path: string, depth: number): string | null {
	if (depth <= SIDEBAR_COLLECTION_INDENT_CAP) return null;
	const segments = String(path ?? '')
		.split(' / ')
		.map((segment) => segment.trim())
		.filter(Boolean);
	const ancestorSegments = segments.slice(0, -1);
	if (ancestorSegments.length === 0) return null;
	return `${ancestorSegments[ancestorSegments.length - 1]} / `;
}

export function scrollExpandedCollectionNodeIntoView(toggleButton: HTMLButtonElement): void {
	if (typeof window === 'undefined') return;
	const collectionNode = toggleButton.closest('.sidebar-collection-node');
	const scrollContainer = toggleButton.closest('.sidebar-collections-menu');
	const nestedShell = collectionNode?.querySelector(':scope > .sidebar-nested-submenu-shell');
	if (!(collectionNode instanceof HTMLElement) || !(scrollContainer instanceof HTMLElement)) return;

	const alignExpandedNode = (): void => {
		const nodeRect = collectionNode.getBoundingClientRect();
		const containerRect = scrollContainer.getBoundingClientRect();
		if (nodeRect.bottom > containerRect.bottom) {
			scrollContainer.scrollTop += nodeRect.bottom - containerRect.bottom + 10;
		}
		if (nodeRect.top < containerRect.top) {
			scrollContainer.scrollTop -= containerRect.top - nodeRect.top + 10;
		}
	};

	let rafId = 0;
	const deadline = window.performance.now() + 360;

	const tick = (): void => {
		alignExpandedNode();
		if (window.performance.now() < deadline) {
			rafId = window.requestAnimationFrame(tick);
		}
	};

	const handleTransitionEnd = (): void => {
		alignExpandedNode();
		if (rafId) window.cancelAnimationFrame(rafId);
		if (nestedShell instanceof HTMLElement) nestedShell.removeEventListener('transitionend', handleTransitionEnd);
	};

	if (nestedShell instanceof HTMLElement) {
		nestedShell.addEventListener('transitionend', handleTransitionEnd);
	}

	rafId = window.requestAnimationFrame(tick);
}

export function clampMobileSidebarProgress(value: number): number {
	if (!Number.isFinite(value)) return 0;
	return Math.max(0, Math.min(1, value));
}

export function getMobileSidebarWidth(drawer: HTMLElement): number {
	const rect = drawer.getBoundingClientRect();
	if (rect.width > 0) return rect.width;
	if (typeof window !== 'undefined') return Math.min(window.innerWidth * 0.86, 320);
	return 320;
}
