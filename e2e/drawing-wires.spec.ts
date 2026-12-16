import { test, expect } from './support/fixtures';
import type { Locator, Page } from '@playwright/test';
import { ensureWritableWorkspace, loginReusingSession } from './support/app';

/**
 * Wires (drawings release 4, markup/wires.ts): with the Wire tool out every symbol shows its
 * terminals; a drag from one terminal to another draws a wire attached at both ends. Move a symbol
 * and the wire follows; delete it and that end goes loose (a hollow ring) where it was; Undo puts
 * the symbol back and the wire is attached again.
 *
 * Leaves nothing behind: the drawing is never saved (Cancel at the end).
 */

const CANVAS = '[data-drawing-canvas]';
const EDITOR_OPEN = '.test-harness-root.editor-open';

async function centre(locator: Locator): Promise<{ x: number; y: number }> {
	const box = await locator.boundingBox();
	expect(box).not.toBeNull();
	return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
	await page.mouse.move(from.x, from.y);
	await page.mouse.down();
	await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 6 });
	await page.mouse.move(to.x, to.y, { steps: 6 });
	await page.mouse.up();
}

/** Where a path ends, on screen. */
async function pathEnd(path: Locator): Promise<{ x: number; y: number }> {
	return path.evaluate((element) => {
		const shape = element as SVGPathElement;
		const point = shape.getPointAtLength(shape.getTotalLength());
		const matrix = shape.getScreenCTM();
		if (!matrix) return { x: Number.NaN, y: Number.NaN };
		return { x: point.x * matrix.a + point.y * matrix.c + matrix.e, y: point.x * matrix.b + point.y * matrix.d + matrix.f };
	});
}

test('a wire joins two terminals, follows a moved symbol, goes loose when it is deleted, and Undo reattaches it', async ({ page }) => {
	test.setTimeout(180_000);
	await loginReusingSession(page);
	await ensureWritableWorkspace(page);
	const canvas = page.locator(CANVAS);

	await page.locator('.top-actions-cluster').hover();
	await page.getByRole('button', { name: 'Add a new drawing' }).click();
	await expect(page.locator(EDITOR_OPEN)).toBeVisible();
	await page.getByRole('button', { name: 'Advanced tools', exact: true }).click();

	const sheet = canvas.locator('[data-pdf-page]').first();
	const at = async (fx: number, fy: number): Promise<{ x: number; y: number }> => {
		const box = await sheet.boundingBox();
		return { x: box!.x + box!.width * fx, y: box!.y + box!.height * fy };
	};
	const placeSchematic = async (search: string, name: string, spot: { x: number; y: number }): Promise<void> => {
		await canvas.getByRole('button', { name: 'Symbol', exact: true }).first().click();
		await canvas.getByRole('button', { name: 'Symbols', exact: true }).click();
		const library = page.getByRole('dialog', { name: 'Symbol library' });
		await library.getByPlaceholder('Search symbols').fill(search);
		await library.getByRole('button', { name, exact: true }).click();
		await expect(library).toHaveCount(0);
		await page.mouse.click(spot.x, spot.y);
	};

	const coilSpot = await at(0.3, 0.3);
	const contactSpot = await at(0.62, 0.5);
	await test.step('place a coil and a contact', async () => {
		await placeSchematic('control relay', 'Coil (control relay)', coilSpot);
		await placeSchematic('normally open contact', 'Contact, normally open', contactSpot);
	});

	const terminals = canvas.locator('[data-wire-terminal]');
	const wires = sheet.locator('svg[class*="_layer_"]:not([class*="Draft"]) > g > path');
	const wireGroups = sheet.locator('svg[class*="_layer_"]:not([class*="Draft"]) > g > g:has(> path)');

	await test.step('the Wire tool shows every terminal, and a drag joins two of them', async () => {
		await expect(terminals).toHaveCount(0);
		await canvas.getByRole('button', { name: 'Wire', exact: true }).first().click();
		// A coil and a contact: two terminals each, the coil's first (it was placed first).
		await expect(terminals).toHaveCount(4);
		const coilRight = await centre(terminals.nth(1));
		const contactLeft = await centre(terminals.nth(2));
		// Let go a little off the terminal: it should still catch.
		await drag(page, coilRight, { x: contactLeft.x + 4, y: contactLeft.y - 3 });
		await expect(wires).toHaveCount(1);
		const end = await pathEnd(wires.first());
		expect(Math.abs(end.x - contactLeft.x)).toBeLessThan(2);
		expect(Math.abs(end.y - contactLeft.y)).toBeLessThan(2);
	});

	await test.step('moving the contact takes the wire with it, while it moves and after', async () => {
		await canvas.getByRole('button', { name: 'Select', exact: true }).first().click();
		// Mid-drag the wire is drawn as a preview following the contact, its saved copy hidden.
		await page.mouse.move(contactSpot.x, contactSpot.y);
		await page.mouse.down();
		await page.mouse.move(contactSpot.x + 20, contactSpot.y + 45, { steps: 6 });
		await expect(sheet.locator('svg[class*="_layerDraft_"] path')).not.toHaveCount(0);
		await expect(wires).toHaveCount(0);
		await page.mouse.move(contactSpot.x + 40, contactSpot.y + 90, { steps: 6 });
		await page.mouse.up();
		await expect(wires).toHaveCount(1);
		await canvas.getByRole('button', { name: 'Wire', exact: true }).first().click();
		const contactLeft = await centre(terminals.nth(2));
		await expect.poll(async () => {
			const end = await pathEnd(wires.first());
			return Math.hypot(end.x - contactLeft.x, end.y - contactLeft.y);
		}).toBeLessThan(2);
	});

	await test.step('deleting the contact leaves a loose end; Undo reattaches it', async () => {
		await canvas.getByRole('button', { name: 'Select', exact: true }).first().click();
		const moved = { x: contactSpot.x + 40, y: contactSpot.y + 90 };
		await page.mouse.click(moved.x, moved.y);
		await page.keyboard.press('Delete');
		// The wire is now a path with its ring, in a group.
		await expect(wireGroups.locator('circle[fill="#ffffff"]')).toHaveCount(1);
		await page.keyboard.press('Control+z');
		await expect(wireGroups.locator('circle[fill="#ffffff"]')).toHaveCount(0);
		await expect(wires).toHaveCount(1);
	});

	await test.step('Add rails puts a pair in the clear; a rung tees onto a rail and follows the pair', async () => {
		await canvas.getByRole('button', { name: 'Wire', exact: true }).first().click();
		await canvas.getByRole('button', { name: 'Add rails' }).click();
		// Selected straight away, its labels ready to change.
		await expect(canvas.getByRole('textbox', { name: 'Left rail' })).toHaveValue('100');
		await expect(canvas.getByRole('textbox', { name: 'Right rail' })).toHaveValue('200');
		// The rails: a path and their labels (a numbered wire is a path and its number, so not that).
		const railsGroup = sheet.locator('svg[class*="_layer_"]:not([class*="Draft"]) > g > g:has(> path):has(> text):not(:has(> text[data-wire-number]))');
		await expect(railsGroup).toHaveCount(1);
		await expect(railsGroup.locator('text').filter({ hasText: /^100$/ })).toHaveCount(1);
		// The transformer across the top: its coil is six arches in the rails' path.
		const railsPath = railsGroup.locator('> path');
		await expect.poll(async () => ((await railsPath.getAttribute('d')) ?? '').split('A').length - 1).toBe(0);
		await canvas.getByRole('button', { name: 'Transformer' }).click();
		await expect.poll(async () => ((await railsPath.getAttribute('d')) ?? '').split('A').length - 1).toBe(6);

		// A rung from the coil's free terminal onto the left rail: a tee, with its dot.
		await canvas.getByRole('button', { name: 'Wire', exact: true }).first().click();
		const coilLeft = await centre(terminals.nth(0));
		const rail = await railsPath.boundingBox();
		const onRail = { x: rail!.x + 1, y: rail!.y + rail!.height * 0.6 };
		await drag(page, coilLeft, onRail);
		const dot = wireGroups.locator('circle:not([fill="#ffffff"])');
		await expect(dot).toHaveCount(1);
		const before = await centre(dot);
		// Wire numbers, now there are rails: the rung on the left rail is 100, and the coil-to-contact
		// wire, a net of its own, the next one up.
		const numbers = sheet.locator('[data-wire-number]');
		await expect(numbers.filter({ hasText: /^100$/ })).toHaveCount(1);
		await expect(numbers.filter({ hasText: /^101$/ })).toHaveCount(1);

		// Moving the pair (grabbed by its left rail) takes the rung's end with it.
		await canvas.getByRole('button', { name: 'Select', exact: true }).first().click();
		await drag(page, { x: onRail.x, y: onRail.y + 20 }, { x: onRail.x - 30, y: onRail.y + 20 });
		await expect.poll(async () => (await centre(dot)).x).toBeLessThan(before.x - 20);
	});

	await test.step('Cancel throws the drawing away', async () => {
		await page.getByRole('button', { name: 'Cancel', exact: true }).click();
		await expect(page.locator(EDITOR_OPEN)).toHaveCount(0);
	});
});
