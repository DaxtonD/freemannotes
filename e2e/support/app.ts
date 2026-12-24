import { expect, type BrowserContext, type Page } from '@playwright/test';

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
 * Against the suite's normal target (`npm run dev` in a plain browser tab) this
 * never finds anything, and that is measured, not assumed: `initPwa()` returns
 * before it starts listening for the browser's `beforeinstallprompt` in exactly
 * that situation, so the prompt cannot appear at all, even when a test dispatches
 * the event itself. It stays because pointing the suite at a production build
 * would bring the prompt back, and then it would cover the first click after login.
 *
 * The same fact is why the install prompt has no journey of its own and was left
 * in App.tsx: there is no way to watch it work under dev without changing what
 * the app does under dev.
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
	await waitForSplashToClear(page);
}

/**
 * The session cookies from this worker's last real sign-in. Module state, so it
 * lives exactly as long as the worker process: a failed test restarts the worker,
 * which throws it away and makes the next test sign in properly.
 */
let reusableSessionCookies: Awaited<ReturnType<BrowserContext['cookies']>> | null = null;

/**
 * Signs in once per worker, then hands later tests the same session cookie
 * instead of typing the password again.
 *
 * Exists because the server used to allow 30 sign-ins per 15 minutes per IP
 * (only wrong passwords count now, server/loginGuard.js), and a carve's journey runs ten times
 * over. Five signed-in tests at `--repeat-each=10` is fifty sign-ins: the first 25
 * tests passed, and every one after that "failed" on a sign-in screen saying
 * "Too many requests", which looks exactly like a broken app.
 *
 * Use plain `login()` in a journey that is ABOUT signing in. Use this one where
 * signing in is only how you get to the screen being tested. It still checks
 * that the app shell really appears, and if the reused cookie has stopped
 * working it falls back to a real sign-in rather than failing on a stale one.
 */
export async function loginReusingSession(page: Page): Promise<void> {
	if (reusableSessionCookies) {
		await page.context().addCookies(reusableSessionCookies);
		await page.goto('/');

		const shell = page.locator('.app-shell');
		const signInForm = page.locator('form.auth-form');
		await expect(shell.or(signInForm)).toBeVisible({ timeout: 30_000 });
		if (await shell.isVisible()) {
			await dismissPwaInstallPromptIfPresent(page);
			await waitForSplashToClear(page);
			return;
		}
		reusableSessionCookies = null;
	}

	await login(page);
	reusableSessionCookies = await page.context().cookies();
}

/**
 * Waits for the startup splash to detach.
 *
 * `.app-shell` becomes visible BEFORE `.splash-overlay` goes away, and the splash
 * sits on top covering the whole viewport — so anything that clicks immediately
 * after login gets "element intercepts pointer events" instead of a click. That
 * reads like a flaky test and is in fact a perfectly deterministic race we lost.
 */
export async function waitForSplashToClear(page: Page): Promise<void> {
	const splash = page.locator('.splash-overlay');
	await splash.waitFor({ state: 'detached', timeout: 30_000 }).catch(async () => {
		// Some paths never mount a splash at all; "it was never there" is success.
		await expect(splash).toHaveCount(0);
	});
}

/**
 * Switches note view (Card / List / Detailed list / Bubble).
 *
 * The four option buttons live inside a popover that the "Choose note view"
 * trigger opens. They are in the DOM and have a real bounding box even while the
 * popover is closed, so a naive "is it visible" check says yes and the click then
 * lands on the header instead. Open the picker first, every time — it closes again
 * after a selection.
 */
export async function switchNoteView(
	page: Page,
	label: 'Card view' | 'List view' | 'Detailed list view' | 'Bubble view',
): Promise<void> {
	await page.locator('button[aria-label="Choose note view"]').click();
	await page.locator(`.app-view-mode-option[aria-label="${label}"]`).click();
}

/**
 * Closes a modal by clicking its backdrop.
 *
 * Kept because it is the only locale-independent way out of a modal that has no
 * Escape handler: a close button's one stable handle is usually
 * `aria-label={t('common.close')}`, and this suite does not key on translated
 * text. The backdrop is a plain overlay with `onClick={onClose}` covering the
 * viewport, so a click near the corner lands on it.
 *
 * Prefer `Escape` where the modal supports it — that is the gesture a real person
 * reaches for, so testing it is testing something that matters. PreferencesModal
 * had no key handler at all until it was given one; if you find another modal in
 * that state, the fix belongs in the modal, not here.
 */
export async function closeModalViaBackdrop(page: Page): Promise<void> {
	await page.mouse.click(6, 6);
}

/**
 * Startup preloads the other workspace by activating it on the server and then restoring this one,
 * and now and then the account is left in Shared With Me, where nothing can be created. Wait for it
 * to settle, and if we're there, switch to the workspace that isn't it. Any journey that creates a
 * note needs this first: without it the create button never appears and the journey times out on a
 * click, looking for all the world like a broken feature.
 */
export async function ensureWritableWorkspace(page: Page): Promise<void> {
	await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => undefined);
	if (await page.locator('.top-actions-cluster').isVisible()) return;
	const entry = page.locator('[data-sidebar-entry="workspaces"]');
	const shell = entry.locator(':scope > .sidebar-submenu-shell');
	const isOpen = await shell.evaluate((element) => element.classList.contains('is-open')).catch(() => false);
	if (!isOpen) await entry.locator(':scope > button.app-sidebar-link').click();
	await entry.locator('.sidebar-workspace-menu .sidebar-workspace-item:not(.is-active)').first().click();
	await expect(page.locator('.top-actions-cluster')).toBeVisible({ timeout: 30_000 });
}
