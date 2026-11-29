import { expect, type Page } from '@playwright/test';

/**
 * Shared helpers for driving the app.
 *
 * Selector policy, which matters more than it sounds: everything here keys on
 * STRUCTURE (`form.auth-form input[type="email"]`), never on visible text. The app
 * ships English and Spanish and every string is supposed to go through `t()`, so a
 * test written against "Sign in" is a test that breaks the day someone's locale
 * preference differs or a translation key lands. Structural selectors also survive
 * copy changes, which happen constantly.
 */

export function requireTestCredentials(): { email: string; password: string } {
	const email = process.env.E2E_EMAIL;
	const password = process.env.E2E_PASSWORD;

	if (!email || !password) {
		throw new Error(
			'E2E_EMAIL and E2E_PASSWORD must be set to run the e2e journeys.\n' +
				'Add them to your gitignored .env — see CONTRIBUTING.md, "End-to-End Smoke Journeys".\n' +
				'They should name a throwaway account on your DEV instance, never a real one.',
		);
	}

	return { email, password };
}

/**
 * Dismisses the "Install Freeman Notes" PWA prompt if it is on screen.
 *
 * This has to be tolerant of the prompt simply not appearing. Whether it shows
 * depends on install state and on a previous dismissal being remembered, so a test
 * that *requires* it to be there is a test that fails on the second run.
 */
export async function dismissPwaInstallPromptIfPresent(page: Page): Promise<void> {
	const dismiss = page.locator('.pwa-install-btn-secondary');
	// A short timeout on purpose: we are asking "is it here now", not waiting for it.
	if (await dismiss.isVisible({ timeout: 2_000 }).catch(() => false)) {
		await dismiss.click();
	}
}

/** Logs in and waits for the authenticated app shell to actually be on screen. */
export async function login(page: Page): Promise<void> {
	const { email, password } = requireTestCredentials();

	await page.goto('/');

	const form = page.locator('form.auth-form');
	await expect(form).toBeVisible();

	await form.locator('input[type="email"]').fill(email);
	// `.first()` because the register variant of this same form adds a second
	// password field for confirmation. On the login variant there is only one, but
	// being explicit costs nothing and stops this breaking if the mode flips.
	await form.locator('input[type="password"]').first().fill(password);
	await form.locator('button[type="submit"]').click();

	/**
	 * Waiting for `.app-shell` is the real assertion that login worked. Waiting for
	 * the form to disappear would not be: the form also disappears when the app
	 * crashes during the auth transition, which is precisely the bug class this
	 * suite is here to catch.
	 */
	await expect(page.locator('.app-shell')).toBeVisible({ timeout: 30_000 });

	await dismissPwaInstallPromptIfPresent(page);
}
