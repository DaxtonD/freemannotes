import { test, expect } from './support/fixtures';
import type { Page, Request } from '@playwright/test';
import { loginReusingSession } from './support/app';

/**
 * The two screens a signed-in person sees after opening an emailed link: the
 * workspace invite (`/invite/<token>`) and the share link (`/share/<token>`).
 *
 * Written against the inline App.tsx versions before their markup moved into a
 * component. The state and the effects that accept the token stay in App (they
 * are wired into workspace activation), so what crosses the new boundary is the
 * state to draw and four or five callbacks. The realistic break is a callback
 * wired to the wrong thing, and the nastiest version of that is the two "where
 * should it go" buttons swapped: both still work, the note just lands in the
 * other workspace. So every button is pressed and what it sent is read back.
 *
 * Two kinds of token:
 * - A made-up one, sent to the real server, which refuses it. That is the error
 *   screen, and it is real end to end. Nothing is created: an unknown token is a
 *   404 before the server looks at anything else.
 * - A mocked one, for the screens a made-up token can never reach (the "where
 *   should it go" choice and the "access granted" result). The accept call is
 *   answered by the test, so no real share is ever accepted, and the mocked
 *   result carries no workspace or note id, so "Open" has nowhere to go and only
 *   leaves the screen.
 *
 * Buttons are found by position in `.auth-mode-row`, because these screens have
 * no other stable handle and this suite does not key on translated text. "Back to
 * app" is always the last one.
 *
 * Rate limit worth knowing about: invite accepts are capped at 40 per 15 minutes
 * per IP. The invite test makes two, so ten runs back to back stays under it, but
 * twenty plus the full suite inside a quarter of an hour does not. If that
 * happens the server answers 429 instead of 404, the screen still shows an error,
 * and the test still passes, which is correct: it is testing the screen, not the
 * server's verdict.
 */

const FAKE_INVITE_TOKEN = 'e2e-fake-invite-token';
const FAKE_SHARE_TOKEN = 'e2e-fake-share-token';
const MOCKED_SHARE_TOKEN = 'e2e-mocked-share-token';

const SHARE_ACCEPT = '**/api/share/accept';
const isInviteAccept = (request: Request) => request.url().endsWith('/api/invites/accept') && request.method() === 'POST';
const shareMetadataUrl = (token: string) => `**/api/share/${token}`;

function routeScreen(page: Page) {
	const card = page.locator('.auth-shell .auth-card');
	const buttons = card.locator('.auth-mode-row button');
	return {
		card,
		title: card.locator('.auth-title'),
		subtitle: card.locator('.auth-subtitle'),
		error: card.locator('.auth-error'),
		hint: card.locator('.auth-hint'),
		buttons,
		back: buttons.last(),
		// The sign-in screen shares the card styling. Its form is how we know we are
		// NOT looking at it.
		signInForm: page.locator('form.auth-form'),
	};
}

/** "Back to app" (or "Open", which ends the same way here) really left the route. */
async function expectBackInTheApp(page: Page): Promise<void> {
	await expect(page).toHaveURL(/\/$/);
	await expect(page.locator('.app-shell')).toBeVisible({ timeout: 30_000 });
	await expect(routeScreen(page).card).toHaveCount(0);
}

function mockShareMetadata(page: Page, entityType: 'note' | 'workspace', label: string) {
	return page.route(shareMetadataUrl(MOCKED_SHARE_TOKEN), (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({
				entityType,
				permission: 'edit',
				expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
				label,
				creator: null,
			}),
		}),
	);
}

/** Answers the accept call and records what the app sent, so it never reaches the server. */
async function mockShareAccept(page: Page, entityType: 'note' | 'workspace'): Promise<Request[]> {
	const seen: Request[] = [];
	await page.route(SHARE_ACCEPT, (route) => {
		seen.push(route.request());
		return route.fulfill({
			status: 200,
			contentType: 'application/json',
			// No workspace or note id on purpose, see the top of the file.
			body: JSON.stringify({ ok: true, status: 'accepted', entityType, permission: 'edit' }),
		});
	});
	return seen;
}

test.describe('invite and share screens after sign-in', () => {
	test.beforeEach(async ({ page }) => {
		// Signing in is only the way in here, and fifty fresh sign-ins trip the
		// server's rate limit. See loginReusingSession.
		await loginReusingSession(page);
	});

	test('invite: a refused token shows the error, Refresh asks again, Back leaves', async ({ page }) => {
		const firstAccept = page.waitForRequest(isInviteAccept);
		await page.goto(`/invite/${FAKE_INVITE_TOKEN}`);
		expect((await firstAccept).postDataJSON()).toEqual({ token: FAKE_INVITE_TOKEN });

		const screen = routeScreen(page);
		await expect(screen.card).toBeVisible();
		await expect(screen.signInForm).toHaveCount(0);
		await expect(screen.title).not.toBeEmpty();
		await expect(screen.error).toBeVisible();
		await expect(screen.error).not.toBeEmpty();
		// Refresh and Back, nothing else.
		await expect(screen.buttons).toHaveCount(2);

		const retry = page.waitForRequest(isInviteAccept);
		await screen.buttons.first().click();
		expect((await retry).postDataJSON()).toEqual({ token: FAKE_INVITE_TOKEN });
		await expect(screen.error).toBeVisible();
		await expect(screen.buttons).toHaveCount(2);

		await screen.back.click();
		await expectBackInTheApp(page);
	});

	test('share: a refused token shows the error, Refresh asks again, Back leaves', async ({ page }) => {
		const isMetadataRead = (request: Request) => request.url().endsWith(`/api/share/${FAKE_SHARE_TOKEN}`) && request.method() === 'GET';
		const firstRead = page.waitForRequest(isMetadataRead);
		await page.goto(`/share/${FAKE_SHARE_TOKEN}`);
		await firstRead;

		const screen = routeScreen(page);
		await expect(screen.card).toBeVisible();
		await expect(screen.signInForm).toHaveCount(0);
		await expect(screen.error).toBeVisible();
		await expect(screen.error).not.toBeEmpty();
		await expect(screen.hint).toHaveCount(0);
		await expect(screen.buttons).toHaveCount(2);

		const retry = page.waitForRequest(isMetadataRead);
		await screen.buttons.first().click();
		await retry;
		await expect(screen.error).toBeVisible();

		await screen.back.click();
		await expectBackInTheApp(page);
	});

	// The two "where should it go" buttons, each checked for what it actually sends.
	for (const [index, target] of [[0, 'personal'], [1, 'shared']] as const) {
		test(`share: a note asks where it goes, and button ${index + 1} sends "${target}"`, async ({ page }) => {
			const label = `E2E mocked note ${target}`;
			await mockShareMetadata(page, 'note', label);
			const accepts = await mockShareAccept(page, 'note');

			await page.goto(`/share/${MOCKED_SHARE_TOKEN}`);
			const screen = routeScreen(page);

			// The choice: the note's name as the title, two places plus Back, and no
			// accept sent yet. Asking first is the whole point of this state.
			await expect(screen.title).toHaveText(label);
			await expect(screen.buttons).toHaveCount(3);
			await expect(screen.error).toHaveCount(0);
			expect(accepts).toHaveLength(0);
			const choosingSubtitle = await screen.subtitle.textContent();

			await screen.buttons.nth(index).click();

			// The result: accepted into the place that was picked, said so, and offered
			// a way in.
			await expect(screen.hint).toBeVisible();
			await expect(screen.hint).toContainText(label);
			await expect(screen.buttons).toHaveCount(2);
			await expect(screen.subtitle).not.toHaveText(choosingSubtitle ?? '');
			expect(accepts).toHaveLength(1);
			expect(accepts[0].postDataJSON()).toEqual({ token: MOCKED_SHARE_TOKEN, target });

			await screen.buttons.first().click();
			await expectBackInTheApp(page);
		});
	}

	test('share: a workspace has no choice to make, it goes straight to the result', async ({ page }) => {
		const label = 'E2E mocked workspace';
		await mockShareMetadata(page, 'workspace', label);
		const accepts = await mockShareAccept(page, 'workspace');

		await page.goto(`/share/${MOCKED_SHARE_TOKEN}`);
		const screen = routeScreen(page);

		await expect(screen.hint).toBeVisible();
		await expect(screen.hint).toContainText(label);
		await expect(screen.title).toHaveText(label);
		// Open and Back: no place buttons were ever offered.
		await expect(screen.buttons).toHaveCount(2);
		expect(accepts).toHaveLength(1);
		// Joining a workspace has no destination, so no target is sent.
		expect(accepts[0].postDataJSON()).toEqual({ token: MOCKED_SHARE_TOKEN });

		// The note and workspace results label their Open button differently. Without
		// keying on the words, the honest check is that the label is not empty.
		await expect(screen.buttons.first()).not.toBeEmpty();
		await screen.buttons.first().click();
		await expectBackInTheApp(page);
	});
});
