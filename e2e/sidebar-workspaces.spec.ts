import { test, expect } from './support/fixtures';
import type { Page } from '@playwright/test';
import { loginReusingSession, switchNoteView } from './support/app';

/**
 * The sidebar's workspace list: the rows you get by opening "Workspaces", the Manage button above
 * them, the share button on a workspace you run, and the little card that says who owns a
 * workspace someone else shared with you.
 *
 * Written against the inline App.tsx version before it moved into its own component. About thirty
 * values cross that boundary, several of them plain booleans (is this a phone, is the drawer open,
 * is the list still loading), and swapping two booleans throws nothing. So every button here gets
 * pressed and its result read back.
 *
 * The test account is deliberately plain: its own Personal workspace and the built-in Shared With
 * Me, nothing owned by anyone else. Two journeys therefore rewrite the server's workspace list on
 * its way to the page (never in the database) so a row grows an owner badge or a share button.
 * One journey switches to Shared With Me for real and back again, since switching is the thing
 * this list exists to do; it waits for each switch to land on the server before the next, so the
 * account always ends where it started.
 *
 * Rows are told apart by position and by the `is-active` class, never by their translated labels.
 * The names below that look like copy ("E2E Owner Person") are this file's own fake data.
 */

const OWNER_NAME = 'E2E Owner Person';
const TEAM_NAME = 'E2E Team Space';

function workspaceMenu(page: Page) {
	const entry = page.locator('[data-sidebar-entry="workspaces"]');
	const menu = entry.locator('.sidebar-workspace-menu');
	return {
		entryButton: entry.locator(':scope > button.app-sidebar-link'),
		shell: entry.locator(':scope > .sidebar-submenu-shell'),
		manage: menu.locator('.sidebar-workspace-manage'),
		items: menu.locator('.sidebar-workspace-item'),
		activeItem: menu.locator('.sidebar-workspace-item.is-active'),
		ownerBadge: menu.locator('.sidebar-workspace-owner-avatar'),
		ownerCard: menu.locator('.sidebar-workspace-owner-inline-overlay'),
		share: menu.locator('.sidebar-workspace-share'),
		legendItems: menu.locator('.sidebar-workspace-legend-item'),
	};
}

async function openWorkspaceMenu(page: Page): Promise<void> {
	const parts = workspaceMenu(page);
	const isOpen = await parts.shell
		.evaluate((element) => element.classList.contains('is-open'))
		.catch(() => false);
	if (!isOpen) await parts.entryButton.click();
	await expect(parts.shell).toHaveClass(/\bis-open\b/);
	await expect(parts.items.first()).toBeVisible();
}

/**
 * Rewrite the non-system workspaces wherever the server describes them. Shared With Me is left
 * alone: it is a system workspace that never shows an owner badge or a share button anyway.
 *
 * Two responses, not one. Besides the list, the app separately asks about the workspace you are
 * in (`GET /api/workspace`) and writes that answer into the same local cache the sidebar reads.
 * Rewriting only the list made the share journey fail three runs in eight: whenever that second
 * answer landed after the list, it put the real name back and the share button vanished.
 */
async function rewriteWorkspaceList(page: Page, edit: (workspace: Record<string, unknown>) => void): Promise<void> {
	const rewrite = (workspace: Record<string, unknown> | null | undefined) => {
		if (workspace && workspace.systemKind !== 'SHARED_WITH_ME') edit(workspace);
	};
	await page.route('**/api/workspaces?**', async (route) => {
		if (route.request().method() !== 'GET') {
			await route.continue();
			return;
		}
		const response = await route.fetch();
		const body = await response.json();
		for (const workspace of body?.workspaces ?? []) rewrite(workspace);
		await route.fulfill({ response, json: body });
	});
	await page.route('**/api/workspace', async (route) => {
		if (route.request().method() !== 'GET') {
			await route.continue();
			return;
		}
		const response = await route.fetch();
		const body = await response.json().catch(() => null);
		if (!body) {
			await route.fulfill({ response });
			return;
		}
		rewrite(body);
		await route.fulfill({ response, json: body });
	});
}

const isActivate = (url: string, method: string) => method === 'POST' && /\/api\/workspaces\/[^/]+\/activate$/.test(new URL(url).pathname);

test.describe('sidebar workspace list (desktop)', () => {
	test('lists the workspaces with the current one marked, and Manage opens the workspace switcher', async ({ page }) => {
		await loginReusingSession(page);
		const parts = workspaceMenu(page);
		await openWorkspaceMenu(page);

		// Personal and Shared With Me, and exactly one of them is where we are.
		await expect(parts.items).toHaveCount(2);
		await expect(parts.activeItem).toHaveCount(1);
		// Nothing here is owned by anyone else, and neither workspace can be shared.
		await expect(parts.ownerBadge).toHaveCount(0);
		await expect(parts.share).toHaveCount(0);

		await parts.manage.click();
		await expect(page.getByRole('dialog')).toBeVisible();
		// Manage folds the list away behind it.
		await expect(parts.shell).not.toHaveClass(/\bis-open\b/);
	});

	test('picking the workspace you are already in, from Trash, takes you back to its notes', async ({ page }) => {
		await loginReusingSession(page);
		const parts = workspaceMenu(page);
		const notesLink = page.locator('[data-sidebar-entry="notes"] > button.app-sidebar-link');
		const trashLink = page.locator('[data-sidebar-entry="trash"] > button.app-sidebar-link');

		await trashLink.click();
		await expect(trashLink).toHaveClass(/\bis-active\b/);

		await openWorkspaceMenu(page);
		await parts.activeItem.click();

		await expect(notesLink).toHaveClass(/\bis-active\b/);
		await expect(trashLink).not.toHaveClass(/\bis-active\b/);
	});

	test('switching to the other workspace and back moves the highlight and tells the server each time', async ({ page }) => {
		await loginReusingSession(page);
		const parts = workspaceMenu(page);
		// Startup preloads the other workspace in the background by activating it on the server
		// and then restoring this one. Let that finish first, so its requests cannot interleave
		// with ours and leave the account somewhere it didn't start.
		await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => undefined);
		await openWorkspaceMenu(page);
		await expect(parts.items).toHaveCount(2);

		const startIndex = (await parts.items.nth(0).getAttribute('class'))?.includes('is-active') ? 0 : 1;
		const otherIndex = 1 - startIndex;

		const switchTo = async (index: number) => {
			await openWorkspaceMenu(page);
			const activated = page.waitForResponse((response) => isActivate(response.url(), response.request().method()));
			await parts.items.nth(index).click();
			const response = await activated;
			expect(response.ok()).toBe(true);
			await expect(parts.items.nth(index)).toHaveClass(/\bis-active\b/);
			await expect(parts.items.nth(1 - index)).not.toHaveClass(/\bis-active\b/);
			return new URL(response.url()).pathname;
		};

		let wentTo: string | null = null;
		let cameBack: string | null = null;
		try {
			wentTo = await switchTo(otherIndex);
		} finally {
			cameBack = await switchTo(startIndex);
		}
		// Two different workspaces were activated, one each way.
		expect(wentTo).not.toBe(cameBack);
	});

	test('the owner badge opens a card that its close button, a click elsewhere, and collapsing the sidebar all close', async ({ page }) => {
		await rewriteWorkspaceList(page, (workspace) => {
			workspace.ownerUserId = 'e2e-someone-else';
			workspace.ownerName = OWNER_NAME;
			workspace.ownerEmail = null;
			workspace.ownerProfileImage = null;
		});
		await loginReusingSession(page);
		const parts = workspaceMenu(page);
		await openWorkspaceMenu(page);

		await expect(parts.ownerBadge).toHaveCount(1);
		// Initials from the owner's name when there is no photo.
		await expect(parts.ownerBadge).toHaveText('EO');
		await expect(parts.ownerCard).toHaveCount(0);

		// Open it, and a click inside the card leaves it open.
		await parts.ownerBadge.click();
		await expect(parts.ownerCard).toBeVisible();
		await expect(parts.ownerCard).toContainText(OWNER_NAME);
		await expect(page.locator('.sidebar-workspace-row.is-owner-overlay-open')).toHaveCount(1);
		await parts.ownerCard.locator('.sidebar-workspace-owner-inline-name').click();
		// Longer than the card's 210 ms close animation, so a close it shouldn't have started
		// would have finished by now.
		await page.waitForTimeout(500);
		await expect(parts.ownerCard).toBeVisible();

		// Its own close button.
		await parts.ownerCard.locator('.sidebar-workspace-owner-inline-close').click();
		await expect(parts.ownerCard).toHaveCount(0);
		await expect(page.locator('.sidebar-workspace-row.is-owner-overlay-open')).toHaveCount(0);

		// A click anywhere else.
		await parts.ownerBadge.click();
		await expect(parts.ownerCard).toBeVisible();
		await page.locator('.app-header-logo-stack').click();
		await expect(parts.ownerCard).toHaveCount(0);

		// Collapsing the sidebar closes it for good, not just out of sight: expanding again
		// and reopening the list shows the badge but no card.
		await parts.ownerBadge.click();
		await expect(parts.ownerCard).toBeVisible();
		const sidebarToggle = page.locator('.app-header-left > button.app-icon-button');
		await sidebarToggle.click();
		await expect(page.locator('aside.app-sidebar')).toHaveClass(/\bis-collapsed\b/);
		await expect(parts.ownerCard).toHaveCount(0);
		await sidebarToggle.click();
		await expect(page.locator('aside.app-sidebar')).not.toHaveClass(/\bis-collapsed\b/);
		await openWorkspaceMenu(page);
		await expect(parts.ownerBadge).toHaveCount(1);
		await page.waitForTimeout(500);
		await expect(parts.ownerCard).toHaveCount(0);
	});

	test('the share button on a workspace you run opens the invite dialog for that workspace', async ({ page }) => {
		// The test account's own workspace, renamed so it no longer reads as "Personal", which is
		// the one kind of workspace you own but cannot share.
		await rewriteWorkspaceList(page, (workspace) => {
			workspace.name = TEAM_NAME;
		});
		await loginReusingSession(page);
		const parts = workspaceMenu(page);
		await openWorkspaceMenu(page);

		await expect(parts.share).toHaveCount(1);
		// On desktop the share button only takes clicks while its row is hovered, the way a mouse
		// gets there anyway. Clicking without hovering first lands on the row instead. And the list
		// can re-render under the pointer while startup is still settling (it reloads after each
		// workspace activation), which drops the hover, so hover and click are retried as a pair.
		await expect(async () => {
			await page.locator('.sidebar-workspace-row.has-share-action').hover();
			await parts.share.click({ timeout: 2_000 });
		}).toPass({ timeout: 20_000 });

		const dialog = page.getByRole('dialog');
		await expect(dialog).toBeVisible();
		await expect(dialog).toContainText(TEAM_NAME);
	});

	test('in Bubble view the list becomes a colour legend with no Manage button', async ({ page }) => {
		await loginReusingSession(page);
		await switchNoteView(page, 'Bubble view');
		const parts = workspaceMenu(page);

		await expect(parts.legendItems.first()).toBeVisible();
		expect(await parts.legendItems.count()).toBeGreaterThanOrEqual(1);
		await expect(parts.manage).toHaveCount(0);
		await expect(parts.items).toHaveCount(0);
		// Each legend entry carries its colour dot.
		await expect(parts.legendItems.first().locator('.sidebar-workspace-legend-swatch-btn')).toHaveCount(1);
	});
});
