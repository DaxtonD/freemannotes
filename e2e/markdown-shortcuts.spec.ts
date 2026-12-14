import { test, expect } from './support/fixtures';
import type { Page } from '@playwright/test';
import { ensureWritableWorkspace, loginReusingSession } from './support/app';

/**
 * Markdown shortcuts in the note editor: typing the markdown for something turns it into that
 * thing as you go, the way most editors do ("# " makes a heading, "**bold** " makes bold text).
 *
 * Each case starts on an empty line of a fresh note, types the markdown exactly as a person would,
 * and then reads back what the editor actually made. Soft assertions, so one run reports every
 * shortcut that doesn't work rather than stopping at the first.
 *
 * The note is discarded at the end (it was never saved), so nothing is left behind.
 */

const EDITOR_OPEN = '.test-harness-root.editor-open';
const EDITOR_BODY = '.tiptap.ProseMirror';
/** New note: discard (X) then save; see note-persistence.spec.ts for why by position. */
const EDITOR_DOCK_BUTTONS = '[class*="editorActions"] button';

async function openNewNote(page: Page): Promise<void> {
	await page.locator('.top-action-primary').click();
	await expect(page.locator(EDITOR_OPEN)).toBeVisible();
	await page.locator(EDITOR_BODY).first().click();
}

/** Start the next case on a fresh, plain paragraph at the end of the note. */
async function freshLine(page: Page): Promise<void> {
	const body = page.locator(EDITOR_BODY).first();
	await body.press('Control+End');
	// Enter out of whatever block the last case left us in (a list item needs two).
	await page.keyboard.press('Enter');
	await page.keyboard.press('Enter');
	await page.keyboard.press('Enter');
	// Whatever that produced, make the current block a plain paragraph again.
	await page.keyboard.press('Control+Alt+0');
}

const BLOCK_CASES: ReadonlyArray<{ name: string; type: string; expect: string; text: string }> = [
	{ name: 'heading 1', type: '# Heading one', expect: 'h1', text: 'Heading one' },
	{ name: 'heading 2', type: '## Heading two', expect: 'h2', text: 'Heading two' },
	{ name: 'heading 3', type: '### Heading three', expect: 'h3', text: 'Heading three' },
	{ name: 'bullet with -', type: '- dash item', expect: 'ul:not([data-type]) > li', text: 'dash item' },
	{ name: 'bullet with *', type: '* star item', expect: 'ul:not([data-type]) > li', text: 'star item' },
	{ name: 'bullet with +', type: '+ plus item', expect: 'ul:not([data-type]) > li', text: 'plus item' },
	{ name: 'numbered list', type: '1. first item', expect: 'ol > li', text: 'first item' },
	{ name: 'quote', type: '> a quotation', expect: 'blockquote', text: 'a quotation' },
	{ name: 'task with [ ]', type: '[ ] open task', expect: 'ul[data-type="taskList"] li[data-checked="false"]', text: 'open task' },
	{ name: 'task with [x]', type: '[x] done task', expect: 'ul[data-type="taskList"] li[data-checked="true"]', text: 'done task' },
	{ name: 'task with - [ ]', type: '- [ ] dash open task', expect: 'ul[data-type="taskList"] li[data-checked="false"]', text: 'dash open task' },
	{ name: 'task with - [x]', type: '- [x] dash done task', expect: 'ul[data-type="taskList"] li[data-checked="true"]', text: 'dash done task' },
	{ name: 'task with * [ ]', type: '* [ ] star open task', expect: 'ul[data-type="taskList"] li[data-checked="false"]', text: 'star open task' },
	{ name: 'code block', type: '``` code here', expect: 'pre', text: 'code here' },
];

const INLINE_CASES: ReadonlyArray<{ name: string; type: string; expect: string; text: string }> = [
	{ name: 'bold **', type: '**bolded** ', expect: 'strong', text: 'bolded' },
	{ name: 'bold __', type: '__underbold__ ', expect: 'strong', text: 'underbold' },
	{ name: 'italic *', type: '*slanted* ', expect: 'em', text: 'slanted' },
	{ name: 'italic _', type: '_underslant_ ', expect: 'em', text: 'underslant' },
	{ name: 'strikethrough', type: '~~struck~~ ', expect: 's', text: 'struck' },
	{ name: 'inline code', type: '`codey` ', expect: 'code', text: 'codey' },
	{ name: 'highlight', type: '==marked== ', expect: 'mark', text: 'marked' },
	{ name: 'link', type: '[a link](https://example.com) ', expect: 'a[href="https://example.com"]', text: 'a link' },
];

test.describe('markdown shortcuts while typing', () => {
	// Fifteen-odd cases typed key by key, each on a fresh line: longer than the default minute.
	test.setTimeout(180_000);

	test('block shortcuts turn into their blocks', async ({ page }) => {
		await loginReusingSession(page);
		await ensureWritableWorkspace(page);
		await openNewNote(page);
		const body = page.locator(EDITOR_BODY).first();
		for (const testCase of BLOCK_CASES) {
			await test.step(testCase.name, async () => {
				await freshLine(page);
				await page.keyboard.type(testCase.type);
				await expect.soft(body.locator(testCase.expect).filter({ hasText: testCase.text }), testCase.name).toHaveCount(1);
				// The markdown itself must be gone, not left as literal text in front of the content.
				await expect.soft(body.locator(testCase.expect).filter({ hasText: testCase.type }), `${testCase.name}: markdown left in`).toHaveCount(0);
			});
		}
		await test.step('horizontal rule', async () => {
			await freshLine(page);
			const before = await body.locator('hr').count();
			await page.keyboard.type('---');
			await expect.soft(body.locator('hr'), 'horizontal rule').toHaveCount(before + 1);
		});
		await page.locator(EDITOR_DOCK_BUTTONS).first().click();
	});

	test('inline shortcuts turn into their formatting', async ({ page }) => {
		await loginReusingSession(page);
		await ensureWritableWorkspace(page);
		await openNewNote(page);
		const body = page.locator(EDITOR_BODY).first();
		for (const testCase of INLINE_CASES) {
			await test.step(testCase.name, async () => {
				await freshLine(page);
				await page.keyboard.type(`plain ${testCase.type}after`);
				await expect.soft(body.locator(testCase.expect).filter({ hasText: testCase.text }), testCase.name).toHaveCount(1);
			});
		}
		await page.locator(EDITOR_DOCK_BUTTONS).first().click();
	});
});

test.describe('pasting markdown', () => {
	test('raw markdown pasted from anywhere arrives formatted', async ({ page }) => {
		await loginReusingSession(page);
		await ensureWritableWorkspace(page);
		await openNewNote(page);
		const body = page.locator(EDITOR_BODY).first();
		// A real paste event carrying only plain text, which is what copying markdown out of a
		// text file, a chat app or another notes app gives you.
		const paste = (text: string): Promise<void> => body.evaluate((element, value) => {
			const data = new DataTransfer();
			data.setData('text/plain', value);
			element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
		}, text);

		await freshLine(page);
		await paste([
			'# Pasted heading',
			'',
			'- a bullet',
			'- [ ] github open',
			'- [x] github done',
			'',
			'[ ] bare open',
			'[x] bare done',
			'',
			'1) paren numbered',
			'',
			'> pasted quote',
			'',
			'some **pasted bold** and *pasted italic* and _under italic_ and [pasted link](https://example.com/pasted)',
		].join('\n'));

		const cases: ReadonlyArray<[string, string, string]> = [
			['heading', 'h1', 'Pasted heading'],
			['bullet', 'ul:not([data-type]) > li', 'a bullet'],
			['github task, open', 'ul[data-type="taskList"] li[data-checked="false"]', 'github open'],
			['github task, done', 'ul[data-type="taskList"] li[data-checked="true"]', 'github done'],
			['bare task, open', 'ul[data-type="taskList"] li[data-checked="false"]', 'bare open'],
			['bare task, done', 'ul[data-type="taskList"] li[data-checked="true"]', 'bare done'],
			['numbered with )', 'ol > li', 'paren numbered'],
			['quote', 'blockquote', 'pasted quote'],
			['bold', 'strong', 'pasted bold'],
			['italic *', 'em', 'pasted italic'],
			['italic _', 'em', 'under italic'],
			['link', 'a[href="https://example.com/pasted"]', 'pasted link'],
		];
		for (const [name, selector, text] of cases) {
			await expect.soft(body.locator(selector).filter({ hasText: text }), `pasted ${name}`).toHaveCount(1);
		}

		// A line that is nothing but italic, which used to read as plain prose and paste as asterisks.
		await freshLine(page);
		await paste('only *lonely italic* here');
		await expect.soft(body.locator('em').filter({ hasText: 'lonely italic' }), 'pasted italic on its own').toHaveCount(1);

		await page.locator(EDITOR_DOCK_BUTTONS).first().click();
	});
});
