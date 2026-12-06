import { test, expect } from './support/fixtures';
import type { Page } from '@playwright/test';
import { loginReusingSession } from './support/app';

/**
 * The sidebar's Sort menu: the three sort orders, Clear sort, and the two nested groups under them
 * (quick filters, and group by week or month).
 *
 * Written against the inline App.tsx version before it moved into its own component. About twenty
 * values cross that boundary, and most of them are setters and "is this one active" flags, which is
 * exactly the kind of thing that swaps silently. So every button is pressed and what it did is read
 * back from two places: the menu's own highlight, and the chip that appears over the grid. The two
 * have to agree, which also catches a menu wired to the wrong piece of state.
 *
 * Nothing here is saved anywhere (sort and filters live in memory and reset on a reload), so the
 * account needs no cleanup. Items are told apart by position and by classes, never by their
 * translated labels.
 */

function sortMenu(page: Page) {
	const entry = page.locator('[data-sidebar-entry="sorting"]');
	const menu = entry.locator(':scope > .sidebar-submenu-shell > .sidebar-submenu');
	return {
		entryButton: entry.locator(':scope > button.app-sidebar-link'),
		shell: entry.locator(':scope > .sidebar-submenu-shell'),
		primaryItems: menu.locator(':scope > .sidebar-submenu-item'),
		activePrimaryItems: menu.locator(':scope > .sidebar-submenu-item.is-active'),
		clearSort: menu.locator(':scope > .sidebar-submenu-action'),
		nestedGroups: menu.locator(':scope > .sidebar-nested-group'),
	};
}

function nestedGroup(page: Page, index: number) {
	const group = sortMenu(page).nestedGroups.nth(index);
	const shell = group.locator(':scope > .sidebar-nested-submenu-shell');
	return {
		toggle: group.locator(':scope > .sidebar-submenu-toggle'),
		shell,
		items: shell.locator('.sidebar-nested-submenu > button'),
		activeItems: shell.locator('.sidebar-nested-submenu > button.is-active'),
	};
}

function scopeChips(page: Page) {
	return page.locator('.note-grid-scope .note-grid-scope-chip');
}

async function openSortMenu(page: Page): Promise<void> {
	const parts = sortMenu(page);
	const isOpen = await parts.shell
		.evaluate((element) => element.classList.contains('is-open'))
		.catch(() => false);
	if (!isOpen) await parts.entryButton.click();
	await expect(parts.shell).toHaveClass(/\bis-open\b/);
	await expect(parts.primaryItems.first()).toBeVisible();
}

test.describe('sidebar sort menu (desktop)', () => {
	test('each sort order highlights itself, adds a chip, flips direction on a second press, and Clear sort undoes it', async ({ page }) => {
		await loginReusingSession(page);
		const parts = sortMenu(page);
		await openSortMenu(page);

		await expect(parts.primaryItems).toHaveCount(3);
		await expect(parts.activePrimaryItems).toHaveCount(0);
		await expect(scopeChips(page)).toHaveCount(0);

		// Date updated: highlighted, and a sort chip over the grid that can flip direction itself.
		const dateUpdated = parts.primaryItems.nth(1);
		await dateUpdated.click();
		await expect(dateUpdated).toHaveClass(/\bis-active\b/);
		await expect(parts.activePrimaryItems).toHaveCount(1);
		await expect(scopeChips(page)).toHaveCount(1);
		await expect(scopeChips(page).first()).toHaveClass(/\bis-interactive\b/);

		// A second press on the active order flips its direction instead of re-selecting it.
		const marker = dateUpdated.locator('.sidebar-sort-direction');
		const before = (await marker.textContent())?.trim() ?? '';
		expect(before.length).toBeGreaterThan(0);
		await dateUpdated.click();
		await expect(marker).not.toHaveText(before);
		await expect(dateUpdated).toHaveClass(/\bis-active\b/);

		// The chip flips the same direction, so the menu and the chip read one piece of state.
		await scopeChips(page).first().click({ position: { x: 12, y: 12 } });
		await expect(marker).toHaveText(before);

		// Picking another order moves the highlight rather than adding a second one.
		await parts.primaryItems.nth(2).click();
		await expect(parts.primaryItems.nth(2)).toHaveClass(/\bis-active\b/);
		await expect(dateUpdated).not.toHaveClass(/\bis-active\b/);
		await expect(parts.activePrimaryItems).toHaveCount(1);
		await parts.primaryItems.nth(0).click();
		await expect(parts.primaryItems.nth(0)).toHaveClass(/\bis-active\b/);
		await expect(parts.activePrimaryItems).toHaveCount(1);

		await parts.clearSort.click();
		await expect(parts.activePrimaryItems).toHaveCount(0);
		await expect(scopeChips(page)).toHaveCount(0);
		// The menu stays open on desktop: nothing here closes the sidebar.
		await expect(parts.shell).toHaveClass(/\bis-open\b/);
	});

	test('quick filters: one at a time, a reminder filter and a sort filter replace each other, and Clear filters empties both', async ({ page }) => {
		await loginReusingSession(page);
		await openSortMenu(page);
		const group = nestedGroup(page, 0);

		await expect(group.toggle).not.toHaveClass(/\bis-open\b/);
		await group.toggle.click();
		await expect(group.toggle).toHaveClass(/\bis-open\b/);
		await expect(group.shell).toHaveClass(/\bis-open\b/);
		await expect(group.items).toHaveCount(5);
		await expect(group.activeItems).toHaveCount(0);

		// Past due (a reminder filter).
		await group.items.nth(0).click();
		await expect(group.items.nth(0)).toHaveClass(/\bis-active\b/);
		await expect(group.activeItems).toHaveCount(1);
		await expect(scopeChips(page)).toHaveCount(1);

		// Least accessed (a sort): replaces past due rather than stacking on it.
		await group.items.nth(2).click();
		await expect(group.items.nth(2)).toHaveClass(/\bis-active\b/);
		await expect(group.items.nth(0)).not.toHaveClass(/\bis-active\b/);
		await expect(group.activeItems).toHaveCount(1);
		await expect(scopeChips(page)).toHaveCount(1);

		// Due soon (a reminder filter again): replaces least accessed the other way round.
		await group.items.nth(1).click();
		await expect(group.items.nth(1)).toHaveClass(/\bis-active\b/);
		await expect(group.items.nth(2)).not.toHaveClass(/\bis-active\b/);
		await expect(group.activeItems).toHaveCount(1);
		await expect(scopeChips(page)).toHaveCount(1);

		// Clear filters.
		await group.items.nth(4).click();
		await expect(group.activeItems).toHaveCount(0);
		await expect(scopeChips(page)).toHaveCount(0);

		await group.toggle.click();
		await expect(group.toggle).not.toHaveClass(/\bis-open\b/);
		await expect(group.shell).not.toHaveClass(/\bis-open\b/);
	});

	test('group by: week or month, one at a time, and Clear grouping removes it', async ({ page }) => {
		await loginReusingSession(page);
		await openSortMenu(page);
		const group = nestedGroup(page, 1);

		await group.toggle.click();
		await expect(group.shell).toHaveClass(/\bis-open\b/);
		await expect(group.items).toHaveCount(3);
		await expect(group.activeItems).toHaveCount(0);

		await group.items.nth(0).click();
		await expect(group.items.nth(0)).toHaveClass(/\bis-active\b/);
		await expect(scopeChips(page)).toHaveCount(1);

		await group.items.nth(1).click();
		await expect(group.items.nth(1)).toHaveClass(/\bis-active\b/);
		await expect(group.items.nth(0)).not.toHaveClass(/\bis-active\b/);
		await expect(scopeChips(page)).toHaveCount(1);

		await group.items.nth(2).click();
		await expect(group.activeItems).toHaveCount(0);
		await expect(scopeChips(page)).toHaveCount(0);

		// The two nested groups open independently of each other.
		const filters = nestedGroup(page, 0);
		await expect(filters.shell).not.toHaveClass(/\bis-open\b/);
		await expect(group.shell).toHaveClass(/\bis-open\b/);
	});
});
