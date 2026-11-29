import { test as base, expect, type Page } from '@playwright/test';

/**
 * The tripwire.
 *
 * Every journey in this directory gets this automatically, and it is the single
 * most valuable thing in the e2e suite — more valuable than any individual
 * assertion we write.
 *
 * Here is why. The failure mode we are actually defending against while splitting
 * App.tsx apart is React error #310: "Rendered more hooks than during the previous
 * render". App.tsx has ~700 hook calls and a set of early `return`s for the
 * unauthenticated states, and React requires that every one of those hooks runs in
 * the same order on every render. Move a single hook across an early return and
 * React throws, the tree unmounts, and the user gets a white screen.
 *
 * The cruel part is how that looks to a test that is only checking its own
 * assertions: `page.goto()` resolves fine, the HTML document is there, and a test
 * asserting "the login form is visible" can pass while the app is dead a moment
 * later on a different route. The error surfaces as an uncaught exception on the
 * page, which Playwright will happily ignore unless something is listening.
 *
 * So we listen. Any uncaught exception fails the test that caused it, whether or
 * not that test thought to look.
 */

type PageErrorCollector = {
	/** Uncaught exceptions — these FAIL the test. */
	readonly pageErrors: Error[];
	/** console.error output — reported, but not fatal. See the note below. */
	readonly consoleErrors: string[];
};

function attachErrorCollectors(page: Page): PageErrorCollector {
	const pageErrors: Error[] = [];
	const consoleErrors: string[] = [];

	page.on('pageerror', (error) => {
		pageErrors.push(error);
	});

	page.on('console', (message) => {
		if (message.type() === 'error') {
			consoleErrors.push(message.text());
		}
	});

	return { pageErrors, consoleErrors };
}

export const test = base.extend<{ errors: PageErrorCollector }>({
	errors: [
		async ({ page }, use, testInfo) => {
			const collector = attachErrorCollectors(page);

			await use(collector);

			/**
			 * console.error is NOT treated as a failure, and that is a deliberate call
			 * rather than laziness. This app is offline-first: it fires requests that
			 * are *expected* to fail, retries them, and logs about it. Failing on any
			 * console.error would mean a suite that goes red for healthy behaviour,
			 * which trains everyone to ignore red — the exact outcome this suite exists
			 * to avoid. They get attached to the report so a human can look when
			 * something else has already gone wrong.
			 */
			if (collector.consoleErrors.length > 0) {
				await testInfo.attach('console-errors.txt', {
					body: collector.consoleErrors.join('\n'),
					contentType: 'text/plain',
				});
			}

			/**
			 * An uncaught exception, on the other hand, is never healthy. If this is
			 * ever hit by a legitimately-expected throw, fix the app or scope the
			 * exception narrowly — do not relax this check.
			 */
			if (collector.pageErrors.length > 0) {
				const detail = collector.pageErrors
					.map((error, index) => `[${index + 1}] ${error.message}\n${error.stack ?? '(no stack)'}`)
					.join('\n\n');
				throw new Error(
					`The page threw ${collector.pageErrors.length} uncaught error(s). ` +
						`A React hook-order violation (#310) looks exactly like this.\n\n${detail}`,
				);
			}
		},
		{ auto: true },
	],
});

export { expect };
