import { defineConfig, devices } from '@playwright/test';
import dotenv from 'dotenv';

// The test account's credentials live in `.env` (gitignored) as E2E_EMAIL and
// E2E_PASSWORD. They are deliberately NOT defaulted in committed code: this
// repository is public, and a password in a tracked file is a password in the
// world's hands, test account or not.
dotenv.config();

/**
 * Playwright config for the end-to-end smoke journeys in `e2e/`.
 *
 * These exist for ONE job: catching the app failing to boot, render or persist —
 * the blank-screen class of bug, React error #310 above all. They are the safety
 * net that makes carving up App.tsx something other than a leap of faith.
 *
 * What these tests are deliberately NOT for: mobile behaviour. We tried that here
 * in July 2026 and it was a waste of a day. Real soft-keyboard `visualViewport`
 * geometry does not simulate in a headless browser, `hasTouch: true` silently
 * forces the whole mobile app shell regardless of viewport width, and the mobile
 * formatting toolbar only mounts when a real on-screen keyboard resizes the
 * viewport — so automation can never reach it. A Playwright "repro" of a mobile
 * keyboard bug actively misled us past the real cause. Mobile gets tested on a real
 * Android device, by a human, and that is not a gap in this file.
 *
 * Desktop boot/render/persist, on the other hand, is pure deterministic logic and
 * exactly what a browser harness is good for.
 */

const DEV_WEB_PORT = Number(process.env.VITE_DEV_PORT ?? 5173);
const BASE_URL = process.env.E2E_BASE_URL ?? `http://localhost:${DEV_WEB_PORT}`;

export default defineConfig({
	testDir: './e2e',

	// Deliberately NOT under `tests/` — `npm test` runs `node --test tests/`, and
	// keeping the two runners in separate trees means neither can ever try to
	// execute the other's files.

	/**
	 * One worker, no parallelism. Every journey logs into the same account against
	 * the same dev database, and two of them creating notes at once would fight over
	 * the note grid and the Yjs registry. Parallelism here would buy seconds and
	 * cost us a flaky suite, which is worse than no suite at all.
	 */
	fullyParallel: false,
	workers: 1,

	/**
	 * No retries, on purpose. A retry turns a flaky test into a green tick, and a
	 * suite you have learned to re-run is a suite you have learned to ignore. The
	 * standing rule for this directory: a test that cannot pass ten runs out of ten
	 * gets deleted, not retried.
	 */
	retries: 0,

	// Fail the run if someone leaves a `test.only` in a committed file.
	forbidOnly: Boolean(process.env.CI),

	reporter: process.env.CI ? [['github'], ['list']] : [['list']],

	timeout: 60_000,
	expect: { timeout: 10_000 },

	use: {
		baseURL: BASE_URL,
		// Traces and screenshots only when something actually broke — they are large
		// and nobody reads them for a passing run.
		trace: 'retain-on-failure',
		screenshot: 'only-on-failure',
		video: 'off',
	},

	projects: [
		{
			name: 'desktop-chromium',
			use: {
				...devices['Desktop Chrome'],
				// Explicitly no `hasTouch` and a desktop width: we want the desktop app
				// shell. See the mobile note at the top of this file.
				viewport: { width: 1440, height: 900 },
			},
		},
	],

	webServer: {
		command: 'npm run dev',
		url: BASE_URL,
		reuseExistingServer: !process.env.CI,
		// Vite plus the backend plus a Prisma client check is not a fast boot, and the
		// dev database is over the LAN.
		timeout: 180_000,
		stdout: 'pipe',
		stderr: 'pipe',
		env: {
			/**
			 * HMR off, and this is load-bearing rather than tidiness. Vite's dev client
			 * calls `location.reload()` on every HMR WebSocket close with no way to opt
			 * out, so a reload can land in the middle of an assertion and present as a
			 * random failure. `VITE_DEV_HMR=0` also strips the injected client script,
			 * which is the only thing that actually stops the socket opening.
			 */
			VITE_DEV_HMR: '0',
		},
	},
});
