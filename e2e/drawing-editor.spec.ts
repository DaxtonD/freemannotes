import { test, expect } from './support/fixtures';
import type { Locator, Page } from '@playwright/test';
import { ensureWritableWorkspace, loginReusingSession } from './support/app';

/**
 * A drawing note on the markup engine (drawings-on-markup-plan.md, release 1): open a new drawing
 * and the pen is already out on a white page, so the first drag draws. Undo and redo float over the
 * page. A second page can be added. Saving keeps the drawing (the keep/discard check counts markup
 * now, not Excalidraw elements), and reopening it shows the stroke again.
 *
 * NOTE ON DATA: leaves an `[e2e]` drawing note in the dev database. Dev only.
 */

const CANVAS = '[data-drawing-canvas]';
const EDITOR_OPEN = '.test-harness-root.editor-open';

/** Pen strokes on a sheet (not the dashed selection outline: nothing is selected when counted). */
function strokes(sheet: Locator): Locator {
	return sheet.locator('svg[class*="_layer_"] > g > path');
}

async function drag(page: Page, sheet: Locator, from: [number, number], to: [number, number]): Promise<void> {
	const box = await sheet.boundingBox();
	expect(box).not.toBeNull();
	const at = (fx: number, fy: number): { x: number; y: number } => ({ x: box!.x + box!.width * fx, y: box!.y + box!.height * fy });
	const start = at(...from);
	const end = at(...to);
	await page.mouse.move(start.x, start.y);
	await page.mouse.down();
	await page.mouse.move((start.x + end.x) / 2, start.y + 20, { steps: 6 });
	await page.mouse.move(end.x, end.y, { steps: 6 });
	await page.mouse.up();
}

test('a new drawing opens with the pen out, draws, adds a page, and keeps what was drawn', async ({ page }) => {
	test.setTimeout(240_000);
	await loginReusingSession(page);
	await ensureWritableWorkspace(page);
	const stamp = Date.now().toString(36);
	const title = `[e2e] drawing ${stamp}`;
	const canvas = page.locator(CANVAS);

	await test.step('open a new drawing: a white page, the pen picked, Cancel but no Done yet', async () => {
		await page.locator('.top-actions-cluster').hover();
		await page.getByRole('button', { name: 'Add a new drawing' }).click();
		await expect(page.locator(EDITOR_OPEN)).toBeVisible();
		await expect(canvas.locator('[data-pdf-page]')).toHaveCount(1);
		await expect(canvas.getByRole('button', { name: 'Pen', exact: true }).first()).toHaveAttribute('aria-pressed', 'true');
		// Nothing to keep yet: Cancel, and no Done until there's a title or a stroke.
		await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
		await expect(page.getByRole('button', { name: 'Done', exact: true })).toHaveCount(0);
		await page.locator('[class*="editorTitleInput"]').fill(title);
		await expect(page.getByRole('button', { name: 'Done', exact: true })).toBeVisible();
	});

	const firstSheet = canvas.locator('[data-pdf-page]').first();

	await test.step('the first drag draws a stroke', async () => {
		await drag(page, firstSheet, [0.3, 0.3], [0.6, 0.4]);
		await expect(strokes(firstSheet)).toHaveCount(1);
	});

	await test.step('the floating undo takes it back, redo brings it back', async () => {
		await canvas.getByRole('button', { name: 'Undo', exact: true }).click();
		await expect(strokes(firstSheet)).toHaveCount(0);
		await canvas.getByRole('button', { name: 'Redo', exact: true }).click();
		await expect(strokes(firstSheet)).toHaveCount(1);
	});

	await test.step('Space turns a pen stroke too, not only symbols and boxes', async () => {
		await canvas.getByRole('button', { name: 'Select', exact: true }).first().click();
		const stroke = strokes(firstSheet).first();
		const before = (await stroke.boundingBox())!;
		// On the line itself: an unfilled stroke has no inside to press.
		const middle = await stroke.evaluate((element) => {
			const path = element as SVGPathElement;
			const point = path.getPointAtLength(path.getTotalLength() / 2);
			const matrix = path.getScreenCTM()!;
			return { x: point.x * matrix.a + matrix.e, y: point.y * matrix.d + matrix.f };
		});
		await page.mouse.click(middle.x, middle.y);
		await page.keyboard.press('Space');
		await expect.poll(async () => Math.round((await stroke.boundingBox())!.width)).toBe(Math.round(before.height));
		await page.keyboard.press('Control+z');
		await expect.poll(async () => Math.round((await stroke.boundingBox())!.width)).toBe(Math.round(before.width));
		await page.keyboard.press('Escape');
	});

	await test.step('a rectangle with a fill picked from the Fill row comes out filled', async () => {
		await canvas.getByRole('button', { name: 'Rectangle', exact: true }).first().click();
		await canvas.getByRole('radio', { name: 'Fill 1', exact: true }).click();
		await drag(page, firstSheet, [0.15, 0.55], [0.35, 0.75]);
		await expect(firstSheet.locator('svg[class*="_layer_"] > g > rect[fill="#dcebd9"]')).toHaveCount(1);
	});

	await test.step('the filled box picks from its middle, goes to the back, and comes to the front again', async () => {
		const shapes = firstSheet.locator('svg[class*="_layer_"] > g > *');
		const tags = async (): Promise<string[]> => shapes.evaluateAll((elements) => elements.map((element) => element.tagName.toLowerCase()));
		// Drawn after the stroke, so it starts on top.
		await expect.poll(tags).toEqual(['path', 'rect']);
		await canvas.getByRole('button', { name: 'Select', exact: true }).first().click();
		const box = await firstSheet.boundingBox();
		await page.mouse.click(box!.x + box!.width * 0.25, box!.y + box!.height * 0.65);
		await canvas.getByRole('button', { name: 'Send to back', exact: true }).click();
		await expect.poll(tags).toEqual(['rect', 'path']);
		await page.keyboard.press('Control+Shift+BracketRight');
		await expect.poll(tags).toEqual(['path', 'rect']);
	});

	await test.step('the box turns: Space a quarter turn, the rotate handle to any angle', async () => {
		const filled = firstSheet.locator('svg[class*="_layer_"] > g > rect[fill="#dcebd9"]');
		// Still selected from the last step.
		await page.keyboard.press('Space');
		await expect(filled).toHaveAttribute('transform', /^rotate\(90 /);
		// Drag the handle down and to the right of the box's centre: 135° clockwise from straight up.
		// (A turned box's screen box is still centred on it.)
		const handle = await firstSheet.locator('circle[class*="rotateHandle"]').boundingBox();
		const drawn = await filled.boundingBox();
		const centre = { x: drawn!.x + drawn!.width / 2, y: drawn!.y + drawn!.height / 2 };
		await page.mouse.move(handle!.x + handle!.width / 2, handle!.y + handle!.height / 2);
		await page.mouse.down();
		await page.mouse.move(centre.x + 80, centre.y + 80, { steps: 8 });
		await page.mouse.up();
		await expect(filled).toHaveAttribute('transform', /^rotate\(135 /);
		await page.keyboard.press('Escape');
	});

	await test.step('the fill bucket refills the box, colours the page where it misses, and Undo takes that back', async () => {
		await canvas.getByRole('button', { name: 'Fill bucket', exact: true }).first().click();
		await canvas.getByRole('radio', { name: 'Fill 2', exact: true }).click();
		// The box's middle is inside it at any angle (it's turned 135° by now).
		const drawn = await firstSheet.locator('svg[class*="_layer_"] > g > rect').boundingBox();
		await page.mouse.click(drawn!.x + drawn!.width / 2, drawn!.y + drawn!.height / 2);
		await expect(firstSheet.locator('svg[class*="_layer_"] > g > rect[fill="#d6e4f7"]')).toHaveCount(1);
		await expect(firstSheet.locator('svg[class*="_layer_"] > g > rect[fill="#dcebd9"]')).toHaveCount(0);
		// Top right of the page: nothing drawn there, so the page itself takes the colour.
		const sheet = await firstSheet.boundingBox();
		await page.mouse.click(sheet!.x + sheet!.width * 0.85, sheet!.y + sheet!.height * 0.12);
		await expect(firstSheet).toHaveCSS('background-color', 'rgb(214, 228, 247)');
		await canvas.getByRole('button', { name: 'Undo', exact: true }).click();
		await expect(firstSheet).toHaveCSS('background-color', 'rgb(255, 255, 255)');
		await canvas.getByRole('button', { name: 'Redo', exact: true }).click();
		await expect(firstSheet).toHaveCSS('background-color', 'rgb(214, 228, 247)');
	});

	await test.step('a dashed line from the line-style row comes out dashed', async () => {
		await canvas.getByRole('button', { name: 'Line', exact: true }).first().click();
		await canvas.getByRole('radio', { name: 'Dashed line', exact: true }).click();
		await drag(page, firstSheet, [0.65, 0.2], [0.9, 0.2]);
		await expect(firstSheet.locator('svg[class*="_layer_"] > g > line[stroke-dasharray]')).toHaveCount(1);
		// Back to solid, so the next line (and the next run) starts plain.
		await canvas.getByRole('radio', { name: 'Solid line', exact: true }).click();
		// Back to the pen for the rest of the journey.
		await canvas.getByRole('button', { name: 'Pen', exact: true }).first().click();
	});

	await test.step('add a second page from the page pill', async () => {
		await canvas.getByRole('button', { name: /^Pages: Page 1 \/ 1$/ }).click();
		await canvas.getByRole('button', { name: 'Add a page after this one' }).first().click();
		await expect(canvas.locator('[data-pdf-page]')).toHaveCount(2);
		// The stroke stays on the first page.
		await expect(strokes(firstSheet)).toHaveCount(1);
		await canvas.getByRole('button', { name: 'Close pages' }).click();
	});

	await test.step('Advanced: symbols, Layers, shapes, graph paper and page sizes; back in Simple what was drawn stays', async () => {
		const toggle = page.getByRole('button', { name: 'Advanced tools', exact: true });
		await expect(toggle).toHaveAttribute('aria-pressed', 'false');
		// Simple offers no Symbol tool and no Layers chip.
		await expect(canvas.getByRole('button', { name: 'Symbol', exact: true })).toHaveCount(0);
		await toggle.click();
		await expect(toggle).toHaveAttribute('aria-pressed', 'true');
		await expect(canvas.getByRole('button', { name: /^Layer: / })).toBeVisible();
		await canvas.getByRole('button', { name: 'Symbol', exact: true }).first().click();
		// Adding the page moved the view onto it, so the symbol goes there, near its top.
		const secondSheet = canvas.locator('[data-pdf-page]').nth(1);
		const sheet = await secondSheet.boundingBox();
		await page.mouse.click(sheet!.x + sheet!.width * 0.7, sheet!.y + 300);
		// Off the page, so the preview of the next symbol isn't counted with the one placed.
		await page.mouse.move(sheet!.x - 40, sheet!.y + 100);
		const symbols = secondSheet.locator('svg[class*="_layer_"] > g > g > svg');
		await expect(symbols).toHaveCount(1);
		// The header's Layers button opens and closes the same Layers panel as the chip.
		const layersButton = page.getByRole('button', { name: 'Layers', exact: true });
		await layersButton.click();
		await expect(layersButton).toHaveAttribute('aria-pressed', 'true');
		await expect(page.getByRole('region', { name: 'Layers' })).toBeVisible();
		await layersButton.click();
		await expect(page.getByRole('region', { name: 'Layers' })).toHaveCount(0);
		// Adding a page now asks which paper.
		await canvas.getByRole('button', { name: /^Pages: Page / }).click();
		await canvas.getByRole('button', { name: 'Add a page after this one' }).first().click();
		await expect(canvas.getByRole('button', { name: 'Graph paper' })).toBeVisible();
		await canvas.getByRole('button', { name: 'Close pages' }).click();

		// The Shapes tool, on the second page so the first page's stroke count stays one.
		const outlines = secondSheet.locator('svg[class*="_layer_"]:not([class*="Draft"]) > g > path');
		const outlineAt = async (index: number): Promise<string> => (await outlines.nth(index).getAttribute('d')) ?? '';
		// Across the sheet, and between 200 and 500 px below its top: the band the symbol went into,
		// which is on screen (the page is far taller than the window).
		const at = async (fx: number, fy: number): Promise<{ x: number; y: number }> => {
			const now = await secondSheet.boundingBox();
			return { x: now!.x + now!.width * fx, y: now!.y + 200 + fy * 300 };
		};
		await canvas.getByRole('button', { name: 'Shapes', exact: true }).first().click();
		// A triangle is dragged out like a box: three corners, closed.
		await canvas.getByRole('radio', { name: 'Triangle', exact: true }).click();
		const triangleFrom = await at(0.1, 0.2);
		const triangleTo = await at(0.3, 0.45);
		await page.mouse.move(triangleFrom.x, triangleFrom.y);
		await page.mouse.down();
		await page.mouse.move(triangleTo.x, triangleTo.y, { steps: 8 });
		await page.mouse.up();
		await expect(outlines).toHaveCount(1);
		expect(await outlineAt(0)).toMatch(/^M[\d.]+ [\d.]+(L[\d.]+ [\d.]+){2}Z$/);
		// A polygon goes down a click per corner and closes on a click back at the first.
		await canvas.getByRole('radio', { name: 'Polygon', exact: true }).click();
		const corners = [await at(0.1, 0.6), await at(0.3, 0.6), await at(0.35, 0.8), await at(0.15, 0.85)];
		for (const corner of corners) await page.mouse.click(corner.x, corner.y);
		await page.mouse.click(corners[0].x, corners[0].y);
		await expect(outlines).toHaveCount(2);
		expect(await outlineAt(1)).toMatch(/^M[\d.]+ [\d.]+(L[\d.]+ [\d.]+){3}Z$/);
		// Rounded corners is a rectangle's option: an outline with four corner arcs.
		await canvas.getByRole('button', { name: 'Rectangle', exact: true }).first().click();
		const rounded = canvas.getByRole('button', { name: 'Rounded corners', exact: true });
		await rounded.click();
		await expect(rounded).toHaveAttribute('aria-pressed', 'true');
		const boxFrom = await at(0.5, 0.6);
		const boxTo = await at(0.7, 0.8);
		await page.mouse.move(boxFrom.x, boxFrom.y);
		await page.mouse.down();
		await page.mouse.move(boxTo.x, boxTo.y, { steps: 8 });
		await page.mouse.up();
		await expect(outlines).toHaveCount(3);
		expect((await outlineAt(2)).match(/A/g)).toHaveLength(4);

		// Page sizes, in the Pages panel for the page you're on. A box near the right edge first, so
		// turning the page portrait has something to cut off. Still rounded, so it's a <path> the
		// outline count sees (a plain rectangle draws as a <rect>).
		const edgeFrom = await at(0.85, 0.1);
		const edgeTo = await at(0.95, 0.3);
		await page.mouse.move(edgeFrom.x, edgeFrom.y);
		await page.mouse.down();
		await page.mouse.move(edgeTo.x, edgeTo.y, { steps: 8 });
		await page.mouse.up();
		await expect(outlines).toHaveCount(4);
		// Square again, so the next run's rectangles start plain.
		await rounded.click();
		await expect(rounded).toHaveAttribute('aria-pressed', 'false');
		const aspect = async (): Promise<number> => {
			const now = await secondSheet.boundingBox();
			return now!.width / now!.height;
		};
		await canvas.getByRole('button', { name: /^Pages: Page / }).click();
		const size = canvas.getByRole('group', { name: 'Size: Page 2' });
		const sizeSelect = size.getByRole('combobox', { name: 'Size' });
		const portrait = size.getByRole('button', { name: 'Portrait' });
		const landscape = size.getByRole('button', { name: 'Landscape' });
		await expect(sizeSelect).toHaveValue('letter');
		await expect(landscape).toHaveAttribute('aria-pressed', 'true');
		expect(await aspect()).toBeCloseTo(792 / 612, 1);
		// The box would be off a portrait page, so it asks first, and Keep leaves the page alone.
		await portrait.click();
		await expect(size.getByRole('alert')).toContainText('off the page');
		await size.getByRole('button', { name: 'Keep this size' }).click();
		await expect(size.getByRole('alert')).toHaveCount(0);
		await expect(landscape).toHaveAttribute('aria-pressed', 'true');
		// Resize anyway turns it; the box stays where it was (off the page now), and Undo turns it back.
		await portrait.click();
		await size.getByRole('button', { name: 'Resize anyway' }).click();
		await expect(portrait).toHaveAttribute('aria-pressed', 'true');
		await expect.poll(aspect).toBeCloseTo(612 / 792, 1);
		await expect(outlines).toHaveCount(4);
		await canvas.getByRole('button', { name: 'Undo', exact: true }).click();
		await expect(landscape).toHaveAttribute('aria-pressed', 'true');
		await expect.poll(aspect).toBeCloseTo(792 / 612, 1);
		// Bigger cuts nothing off, so no question: Tabloid, still landscape.
		await sizeSelect.selectOption('tabloid');
		await expect(sizeSelect).toHaveValue('tabloid');
		await expect.poll(aspect).toBeCloseTo(1224 / 792, 1);
		await canvas.getByRole('button', { name: 'Close pages' }).click();

		// Schematic symbols: a coil names itself CR1, the contact placed after it takes its coil's
		// label, and the Label field in the options row renames one.
		const labels = secondSheet.locator('svg[class*="_layer_"]:not([class*="Draft"]) text');
		const placeSchematic = async (search: string, name: string, fx: number): Promise<void> => {
			await canvas.getByRole('button', { name: 'Symbol', exact: true }).first().click();
			await canvas.getByRole('button', { name: 'Symbols', exact: true }).click();
			const library = page.getByRole('dialog', { name: 'Symbol library' });
			await library.getByPlaceholder('Search symbols').fill(search);
			await library.getByRole('button', { name, exact: true }).click();
			await expect(library).toHaveCount(0);
			const spot = await at(fx, 0.02);
			await page.mouse.click(spot.x, spot.y);
		};
		await placeSchematic('control relay', 'Coil (control relay)', 0.3);
		await expect(labels.filter({ hasText: /^CR1$/ })).toHaveCount(1);
		await placeSchematic('normally open contact', 'Contact, normally open', 0.42);
		await expect(labels.filter({ hasText: /^CR1$/ })).toHaveCount(2);
		await canvas.getByRole('button', { name: 'Select', exact: true }).first().click();
		const coilSpot = await at(0.3, 0.02);
		await page.mouse.click(coilSpot.x, coilSpot.y);
		const labelField = canvas.getByRole('textbox', { name: 'Label' });
		await expect(labelField).toHaveValue('CR1');
		await labelField.fill('CR7');
		await labelField.press('Enter');
		await expect(labels.filter({ hasText: /^CR7$/ })).toHaveCount(1);
		await expect(labels.filter({ hasText: /^CR1$/ })).toHaveCount(1);
		await page.keyboard.press('Escape');

		// End on a tool Simple doesn't have, for the hand-back below.
		await canvas.getByRole('button', { name: 'Shapes', exact: true }).first().click();

		// Back to Simple: the symbols (the receptacle, the coil and its contact) and the shapes stay
		// put, and the Shapes tool hands back to the pen.
		await toggle.click();
		await expect(toggle).toHaveAttribute('aria-pressed', 'false');
		await expect(symbols).toHaveCount(3);
		await expect(outlines).toHaveCount(4);
		await expect(canvas.getByRole('button', { name: 'Pen', exact: true }).first()).toHaveAttribute('aria-pressed', 'true');
		// Simple keeps the sizes but doesn't offer to change them.
		await canvas.getByRole('button', { name: /^Pages: Page / }).click();
		await expect(canvas.getByRole('region', { name: 'Pages' })).toBeVisible();
		await expect(canvas.getByRole('group', { name: /^Size: / })).toHaveCount(0);
		await canvas.getByRole('button', { name: 'Close pages' }).click();
		expect(await secondSheet.boundingBox().then((box) => box!.width / box!.height)).toBeCloseTo(1224 / 792, 1);
	});

	await test.step('Done keeps it, and reopening it shows the stroke and the page colour', async () => {
		// A new drawing has Cancel and, once something's drawn, Done: the same words as every note editor.
		await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
		await page.getByRole('button', { name: 'Done', exact: true }).click();
		await expect(page.locator(EDITOR_OPEN)).toHaveCount(0);
		const card = page.locator('[class*="_card_"]').filter({ hasText: title });
		await expect(card).toBeVisible({ timeout: 30_000 });
		// The card's picture is the drawing itself (a PNG made from the markup), not the placeholder
		// (an SVG) and not the empty skeleton.
		await expect.poll(
			async () => (await card.locator('img[class*="drawingThumbnail"]').getAttribute('src').catch(() => null))?.slice(0, 15) ?? null,
			{ timeout: 30_000 },
		).toBe('data:image/png;');
		await card.click();
		await expect(page.locator(EDITOR_OPEN)).toBeVisible();
		await expect(canvas.locator('[data-pdf-page]')).toHaveCount(2);
		await expect(strokes(canvas.locator('[data-pdf-page]').first())).toHaveCount(1);
		// One colour for the whole drawing: the page added after the bucket has it too.
		await expect(canvas.locator('[data-pdf-page]').nth(1)).toHaveCSS('background-color', 'rgb(214, 228, 247)');
		// And it's still Tabloid landscape: the size was saved with the page.
		const reopened = await canvas.locator('[data-pdf-page]').nth(1).boundingBox();
		expect(reopened!.width / reopened!.height).toBeCloseTo(1224 / 792, 1);
		await page.getByRole('button', { name: 'Done', exact: true }).click();
		await expect(page.locator(EDITOR_OPEN)).toHaveCount(0);
	});
});
