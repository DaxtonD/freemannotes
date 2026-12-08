import { test, expect } from './support/fixtures';
import type { Page } from '@playwright/test';
import { loginReusingSession } from './support/app';

/**
 * The sidebar's group menus: Reminders, Labels, Collections and Collaborators. One block of markup
 * draws all four, switching on which group it's in.
 *
 * Written against the inline App.tsx version before it moved into its own component. About twenty
 * values cross that boundary: the group's items, three different "which one is active" values
 * (labels are a list, reminders one mode, collaborators one person), the setters behind them, two
 * "manage" modals and the collection tree, which App still draws. Any of those can be wired to the
 * wrong thing without anything throwing, so every item pressed is read back twice, from the
 * menu's own highlight and from the chip that appears over the grid, and the two have to agree.
 *
 * Filters live in memory and reset on a reload, so nothing here needs cleaning up. Items are told
 * apart by position and class, not by their translated labels.
 */

function groupMenu(page: Page, id: 'reminders' | 'labels' | 'collections' | 'collaborators') {
	const entry = page.locator(`[data-sidebar-entry="${id}"]`);
	const menu = entry.locator(':scope > .sidebar-submenu-shell > .sidebar-submenu');
	return {
		entryButton: entry.locator(':scope > button.app-sidebar-link'),
		shell: entry.locator(':scope > .sidebar-submenu-shell'),
		items: menu.locator(':scope > button.sidebar-submenu-item'),
		activeItems: menu.locator(':scope > button.sidebar-submenu-item.is-active'),
		actions: menu.locator(':scope > button.sidebar-submenu-action'),
		muted: menu.locator(':scope > .sidebar-submenu-muted'),
		collectionItems: menu.locator('.sidebar-collection-item'),
	};
}

function scopeChips(page: Page) {
	return page.locator('.note-grid-scope .note-grid-scope-chip');
}

async function openGroup(page: Page, id: Parameters<typeof groupMenu>[1]): Promise<ReturnType<typeof groupMenu>> {
	const parts = groupMenu(page, id);
	const isOpen = await parts.shell.evaluate((element) => element.classList.contains('is-open')).catch(() => false);
	if (!isOpen) await parts.entryButton.click();
	await expect(parts.shell).toHaveClass(/\bis-open\b/);
	return parts;
}

/** A "Manage ..." button opens its modal; the modal's own close button shuts it again. */
async function expectManageButtonOpensModal(page: Page, button: ReturnType<typeof groupMenu>['actions']): Promise<void> {
	const dialogs = page.locator('[role="dialog"]:visible');
	const before = await dialogs.count();
	await button.click();
	await expect(dialogs).toHaveCount(before + 1);
	// "Close" is the one aria-label both modals share; neither listens for Escape.
	await dialogs.last().locator('button[aria-label="Close"]').first().click();
	await expect(dialogs).toHaveCount(before);
}

test.describe('sidebar group menus (desktop)', () => {
	test('reminders: each filter highlights itself and adds a chip, one at a time, and Clear removes it', async ({ page }) => {
		await loginReusingSession(page);
		const parts = await openGroup(page, 'reminders');

		await expect(parts.items).toHaveCount(5);
		await expect(parts.actions).toHaveCount(1);
		await expect(parts.activeItems).toHaveCount(0);
		await expect(scopeChips(page)).toHaveCount(0);

		for (const index of [1, 0, 4]) {
			await parts.items.nth(index).click();
			await expect(parts.items.nth(index)).toHaveClass(/\bis-active\b/);
			await expect(parts.activeItems).toHaveCount(1);
			await expect(scopeChips(page)).toHaveCount(1);
		}

		await parts.actions.first().click();
		await expect(parts.activeItems).toHaveCount(0);
		await expect(scopeChips(page)).toHaveCount(0);
		await expect(parts.shell).toHaveClass(/\bis-open\b/);
	});

	test('labels: Manage Labels opens its modal, and each label toggles on and off with a chip', async ({ page }) => {
		await loginReusingSession(page);
		const parts = await openGroup(page, 'labels');

		await expect(parts.actions).toHaveCount(1);
		await expectManageButtonOpensModal(page, parts.actions.first());

		if ((await parts.items.count()) === 0) {
			// A fresh test account has no labels: one muted "none yet" line and nothing to press.
			// Make two, once, through Manage Labels, so the part of the menu that matters (pressing a
			// label filters by it) is actually exercised. They stay, as test data.
			await expect(parts.muted).toHaveCount(1);
			await parts.actions.first().click();
			const dialog = page.locator('[role="dialog"]:visible').last();
			for (const name of ['e2e label A', 'e2e label B']) {
				await dialog.locator('#note-label-name').fill(name);
				await dialog.getByRole('button', { name: 'Create', exact: true }).click();
			}
			await dialog.locator('button[aria-label="Close"]').first().click();
			await expect(parts.items).toHaveCount(2);
		}
		const labelCount = await parts.items.count();
		test.info().annotations.push({ type: 'labels', description: String(labelCount) });
		await expect(parts.activeItems).toHaveCount(0);
		const first = parts.items.first();
		await first.click();
		await expect(first).toHaveClass(/\bis-active\b/);
		await expect(scopeChips(page)).toHaveCount(1);
		if (labelCount > 1) {
			// Labels stack: a second one adds to the first rather than replacing it.
			await parts.items.nth(1).click();
			await expect(parts.activeItems).toHaveCount(2);
			await parts.items.nth(1).click();
			await expect(parts.activeItems).toHaveCount(1);
		}
		await first.click();
		await expect(parts.activeItems).toHaveCount(0);
		await expect(scopeChips(page)).toHaveCount(0);
	});

	test('collections: Manage Collections opens its modal, and the tree App draws is inside the menu', async ({ page }) => {
		await loginReusingSession(page);
		const parts = await openGroup(page, 'collections');

		await expect(parts.actions).toHaveCount(1);
		await expectManageButtonOpensModal(page, parts.actions.first());

		const collectionCount = await parts.collectionItems.count();
		test.info().annotations.push({ type: 'collections', description: String(collectionCount) });
		if (collectionCount === 0) {
			await expect(parts.muted).toHaveCount(1);
			return;
		}
		const first = parts.collectionItems.first();
		await first.click();
		await expect(first).toHaveClass(/\bis-active\b/);
		await expect(scopeChips(page)).toHaveCount(1);
		await scopeChips(page).first().locator('button').last().click();
		await expect(scopeChips(page)).toHaveCount(0);
		await expect(first).not.toHaveClass(/\bis-active\b/);
	});

	test('collaborators: one at a time, with a Clear that only appears while one is chosen', async ({ page }) => {
		await loginReusingSession(page);
		const parts = await openGroup(page, 'collaborators');

		const peopleCount = await parts.items.count();
		test.info().annotations.push({ type: 'collaborators', description: String(peopleCount) });
		if (peopleCount === 0) {
			await expect(parts.muted).toHaveCount(1);
			await expect(parts.actions).toHaveCount(0);
			return;
		}
		await expect(parts.actions).toHaveCount(0);
		const first = parts.items.first();
		await first.click();
		await expect(first).toHaveClass(/\bis-active\b/);
		await expect(parts.activeItems).toHaveCount(1);
		await expect(scopeChips(page)).toHaveCount(1);
		await expect(parts.actions).toHaveCount(1);

		// Pressing the chosen person again clears it.
		await first.click();
		await expect(parts.activeItems).toHaveCount(0);
		await expect(scopeChips(page)).toHaveCount(0);
		await expect(parts.actions).toHaveCount(0);

		// ...and so does Clear.
		await first.click();
		await expect(parts.actions).toHaveCount(1);
		await parts.actions.first().click();
		await expect(parts.activeItems).toHaveCount(0);
		await expect(scopeChips(page)).toHaveCount(0);
	});
});
