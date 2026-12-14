import { test, expect } from './support/fixtures';
import type { Locator, Page } from '@playwright/test';
import { ensureWritableWorkspace, loginReusingSession } from './support/app';

/**
 * Highlight colours in the note editor: the preset swatches, and the custom picker behind the
 * "+" swatch.
 *
 * The thing under test is readability, measured the way a browser actually paints it: the
 * computed background of the highlight against the computed text colour inside it, which must be
 * 4.5:1 or better whatever the theme. Before 2026-12 the presets were see-through and inherited
 * the note's text colour, and on a lot of theme and note-colour combinations that wasn't.
 *
 * Each test types into a fresh note and discards it, so nothing is left behind.
 */

const EDITOR_OPEN = '.test-harness-root.editor-open';
const EDITOR_BODY = '.tiptap.ProseMirror';
/** New note: discard (X) then save; see note-persistence.spec.ts for why by position. */
const EDITOR_DOCK_BUTTONS = '[class*="editorActions"] button';

async function openNoteWithSelectedText(page: Page, text: string): Promise<Locator> {
	await page.locator('.top-action-primary').click();
	await expect(page.locator(EDITOR_OPEN)).toBeVisible();
	const body = page.locator(EDITOR_BODY).first();
	await body.click();
	await page.keyboard.type(text);
	await page.keyboard.press('Shift+Home');
	return body;
}

async function openHighlightMenu(page: Page): Promise<void> {
	// The condensed toolbar keeps Highlight inside its Formatting section; open that first if so.
	const highlight = page.locator('button[aria-label="Highlight color"]:visible').first();
	if (!(await highlight.isVisible())) {
		await page.getByRole('toolbar', { name: 'Formatting' }).getByRole('button', { name: 'Formatting', exact: true }).click();
	}
	await highlight.click();
}

/** Contrast of what the browser actually paints: the mark's background against its text. */
async function paintedContrast(mark: Locator): Promise<{ ratio: number; background: string; text: string }> {
	return mark.evaluate((element) => {
		const style = getComputedStyle(element);
		const channels = (value: string): number[] => (value.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).map(Number);
		const luminance = ([r, g, b]: number[]): number => {
			const linear = (v: number): number => {
				const n = v / 255;
				return n <= 0.03928 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
			};
			return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
		};
		// What text is painted with in Chrome: the fill colour wins over `color` when set.
		const text = style.webkitTextFillColor || style.color;
		const a = luminance(channels(style.backgroundColor));
		const b = luminance(channels(text));
		return { ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), background: style.backgroundColor, text };
	});
}

test.describe('highlight colours', () => {
	test.setTimeout(120_000);

	test('a preset highlight carries its own readable text colour', async ({ page }) => {
		await loginReusingSession(page);
		await ensureWritableWorkspace(page);
		const body = await openNoteWithSelectedText(page, 'preset highlight text');
		await openHighlightMenu(page);
		await page.getByRole('button', { name: 'Yellow highlight' }).click();

		const mark = body.locator('mark[data-color="var(--hl-yellow)"]');
		await expect(mark).toHaveText('preset highlight text');
		const painted = await paintedContrast(mark);
		expect(painted.ratio, `${painted.text} on ${painted.background}`).toBeGreaterThanOrEqual(4.5);

		await page.locator(EDITOR_DOCK_BUTTONS).first().click();
	});

	test('a custom colour from the picker applies exactly, reads, and is offered again next time', async ({ page }) => {
		await loginReusingSession(page);
		await ensureWritableWorkspace(page);
		const body = await openNoteWithSelectedText(page, 'custom highlight text');
		await openHighlightMenu(page);
		await page.getByRole('button', { name: 'Custom color' }).click();

		// Low in the square and well to the right: a deep, saturated colour, the kind the old
		// inherit-the-text-colour rule would have left unreadable on a light theme.
		const square = page.getByRole('slider', { name: 'Saturation and brightness' });
		await expect(square).toBeVisible();
		const box = (await square.boundingBox())!;
		await page.mouse.click(box.x + box.width * 0.9, box.y + box.height * 0.8);
		await page.getByRole('button', { name: 'Apply' }).click();

		const mark = body.locator('mark[data-color^="#"]');
		await expect(mark).toHaveText('custom highlight text');
		const hex = (await mark.getAttribute('data-color'))!;
		expect(hex).toMatch(/^#[0-9a-f]{6}$/);
		const painted = await paintedContrast(mark);
		expect(painted.ratio, `${painted.text} on ${painted.background}`).toBeGreaterThanOrEqual(4.5);
		// The colour that was picked, not a theme's version of it.
		const [r, g, b] = [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16));
		expect(painted.background).toBe(`rgb(${r}, ${g}, ${b})`);

		// The menu closed, and reopening it offers that colour as a one-press swatch.
		await expect(page.getByRole('slider', { name: 'Saturation and brightness' })).toHaveCount(0);
		await openHighlightMenu(page);
		await expect(page.locator(`[data-highlight-recent="${hex}"]`)).toBeVisible();
		await page.keyboard.press('Escape');

		await page.locator(EDITOR_DOCK_BUTTONS).first().click();
	});

	test('typing a hex value and pressing Enter highlights the text that was selected', async ({ page }) => {
		await loginReusingSession(page);
		await ensureWritableWorkspace(page);
		const body = await openNoteWithSelectedText(page, 'typed hex highlight');
		await openHighlightMenu(page);
		await page.getByRole('button', { name: 'Custom color' }).click();

		const hexField = page.getByRole('textbox', { name: 'Hex color' });
		await hexField.fill('#1e3a8a');
		await hexField.press('Enter');

		// Focus went to the hex field and back: the selection it came back to is what got the colour.
		const mark = body.locator('mark[data-color="#1e3a8a"]');
		await expect(mark).toHaveText('typed hex highlight');
		const painted = await paintedContrast(mark);
		expect(painted.background).toBe('rgb(30, 58, 138)');
		expect(painted.ratio, `${painted.text} on ${painted.background}`).toBeGreaterThanOrEqual(4.5);

		await page.locator(EDITOR_DOCK_BUTTONS).first().click();
	});
});
