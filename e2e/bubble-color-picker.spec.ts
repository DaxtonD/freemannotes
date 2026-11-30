import { test, expect } from './support/fixtures';
import type { Page, Request } from '@playwright/test';
import { loginReusingSession, switchNoteView } from './support/app';

/**
 * The workspace colour picker in Bubble view: the little popover of swatches you
 * get by clicking a workspace's colour dot in the sidebar.
 *
 * Written against the inline App.tsx version before it moved into a component.
 * What crosses the boundary is which workspace it's open on, where its dot is
 * (the popover positions itself from that), the current choice, and two
 * callbacks. The popover also owns a window-level "click anywhere else closes
 * me" listener, which is the piece most likely to quietly stop working in a
 * move: nothing throws if it never gets attached, the popover just stays open.
 *
 * Picking a colour really saves it, to the test account's own preferences on the
 * dev server. It is a per-user setting on a throwaway account, so that is fine,
 * and it means the test checks the request the app actually sent. Each run picks
 * a colour that is not the current one, so it changes something every time.
 *
 * Swatches are told apart by their `title`, which is the colour token (`teal`,
 * `rose-deep`...). Those are data, not translated copy.
 */

const PREFERENCES_POST = (request: Request) => request.url().includes('/api/user/preferences') && request.method() === 'POST';

function pickerParts(page: Page) {
	const picker = page.locator('.sidebar-bubble-color-picker');
	return {
		dots: page.locator('.sidebar-workspace-legend-swatch-btn'),
		picker,
		options: picker.locator('[role="option"]'),
		selected: picker.locator('[role="option"][aria-selected="true"]'),
		unselected: picker.locator('[role="option"][aria-selected="false"]'),
	};
}

test.describe('bubble view workspace colour picker', () => {
	test.beforeEach(async ({ page }) => {
		await loginReusingSession(page);
		await switchNoteView(page, 'Bubble view');
		await expect(pickerParts(page).dots.first()).toBeVisible();
	});

	test('opens under its dot, and a click anywhere else closes it', async ({ page }) => {
		const parts = pickerParts(page);
		const dot = parts.dots.first();

		await expect(parts.picker).toHaveCount(0);
		await dot.click();

		await expect(parts.picker).toBeVisible();
		await expect(dot).toHaveClass(/\bis-active\b/);
		// One swatch per colour token, and at most one of them marked as the choice.
		expect(await parts.options.count()).toBeGreaterThan(1);
		expect(await parts.selected.count()).toBeLessThanOrEqual(1);

		// Placed from the dot's position: just below it when there is room (a desktop
		// sidebar near the top always has room), and never off the right edge.
		const dotBox = await dot.boundingBox();
		const pickerBox = await parts.picker.boundingBox();
		expect(dotBox && pickerBox).toBeTruthy();
		expect(pickerBox!.y).toBeGreaterThanOrEqual(dotBox!.y + dotBox!.height);
		expect(pickerBox!.y).toBeLessThan(dotBox!.y + dotBox!.height + 40);
		expect(pickerBox!.x + pickerBox!.width).toBeLessThanOrEqual(page.viewportSize()!.width);

		// A press inside the popover, away from any swatch, must NOT close it. This
		// is the positive control for the outside-click check below: without it, a
		// listener that closed on every press would pass.
		await page.mouse.move(pickerBox!.x + 2, pickerBox!.y + 2);
		await page.mouse.down();
		await page.mouse.up();
		await expect(parts.picker).toBeVisible();

		// A press well away from the sidebar.
		const viewport = page.viewportSize()!;
		await page.mouse.click(viewport.width - 20, viewport.height - 20);
		await expect(parts.picker).toHaveCount(0);
		await expect(dot).not.toHaveClass(/\bis-active\b/);
	});

	test('picking a colour saves it, recolours the dot, and marks it chosen next time', async ({ page }) => {
		const parts = pickerParts(page);
		const dot = parts.dots.first();
		const styleBefore = await dot.getAttribute('style');

		await dot.click();
		await expect(parts.picker).toBeVisible();

		const choice = parts.unselected.first();
		const token = await choice.getAttribute('title');
		expect(token).toBeTruthy();

		const save = page.waitForRequest(PREFERENCES_POST);
		await choice.click();
		const body = (await save).postDataJSON() as { bubbleWorkspaceColors?: Record<string, string> };

		// The save carries the new choice. Other workspaces' existing choices ride
		// along in the same object, and the dot's DOM doesn't name its workspace, so
		// "it's in there" is the check; the recolour and re-open below pin down that
		// it went to THIS workspace.
		expect(body.bubbleWorkspaceColors).toBeTruthy();
		expect(Object.values(body.bubbleWorkspaceColors!)).toContain(token);

		await expect(parts.picker).toHaveCount(0);
		await expect(dot).not.toHaveClass(/\bis-active\b/);
		await expect(dot).not.toHaveAttribute('style', styleBefore ?? '');

		await dot.click();
		await expect(parts.picker).toBeVisible();
		await expect(parts.selected).toHaveCount(1);
		await expect(parts.selected).toHaveAttribute('title', token!);
	});
});
