#!/usr/bin/env node
'use strict';

/**
 * One command that says whether the tree is safe to commit.
 *
 * This exists because the verification discipline was three separate commands plus a comparison
 * done by eye, and an agent (or a human at 11pm) had to remember all of it. The comparison is the
 * part that actually got skipped: this repo carries a pile of pre-existing `tsc` errors, so the
 * only meaningful check is "is the error SET the same as before", and nobody diffs a 72-line list
 * by hand. Counting them is worse than useless - two errors can cancel out and the count holds
 * steady while something real broke.
 *
 * So: normalise the errors (strip line/column, sort), compare against a committed baseline, and
 * print only what CHANGED. New errors fail. Fixed errors pass, and tell you to refresh the
 * baseline so the gain is locked in.
 *
 *   node scripts/verify.cjs              # tsc + tests + build
 *   node scripts/verify.cjs --fast       # skip the build (~20s faster)
 *   node scripts/verify.cjs --accept     # rewrite the tsc baseline from the current state
 *
 * The build goes to a temp directory on purpose. Building into `dist/` while the production
 * server is running fails EPERM on Windows and can leave `dist/` empty, which looks exactly like
 * a broken app.
 */

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const BASELINE = path.join(__dirname, 'tsc-baseline.txt');
const args = new Set(process.argv.slice(2));
const FAST = args.has('--fast');
const ACCEPT = args.has('--accept');

const t0 = Date.now();
let failed = false;

function heading(text) {
	process.stdout.write(`\n=== ${text} ===\n`);
}

function run(command, commandArgs, options = {}) {
	return spawnSync(command, commandArgs, {
		cwd: ROOT,
		encoding: 'utf8',
		shell: process.platform === 'win32',
		...options,
	});
}

/**
 * One error per line, position stripped, sorted.
 *
 * `file(12,34): error TS2322: ...` becomes `file: error TS2322: ...`, so the baseline survives
 * every edit that merely moves code around - which is most of them, and otherwise every refactor
 * would look like 72 new errors and 72 fixed ones.
 */
function normaliseTscOutput(raw) {
	return raw
		.split(/\r?\n/)
		.filter((line) => line.includes('error TS'))
		.map((line) => line.replace(/\((\d+),(\d+)\)/, '').trim())
		.sort();
}

// ─── 1. TypeScript ───────────────────────────────────────────────────────────

heading('typescript');
const tsc = run('npx', ['tsc', '--noEmit']);
const current = normaliseTscOutput(`${tsc.stdout || ''}${tsc.stderr || ''}`);

if (ACCEPT) {
	fs.writeFileSync(BASELINE, `${current.join('\n')}\n`, 'utf8');
	console.log(`baseline rewritten: ${current.length} known errors`);
} else if (!fs.existsSync(BASELINE)) {
	console.log(`no baseline yet - run with --accept to record the current ${current.length} errors`);
	failed = true;
} else {
	const baseline = fs.readFileSync(BASELINE, 'utf8').split(/\r?\n/).filter(Boolean).sort();
	// Multisets, not sets: three identical-after-normalisation errors collapsing to one would
	// hide two real regressions.
	const tally = (lines) => lines.reduce((acc, line) => acc.set(line, (acc.get(line) ?? 0) + 1), new Map());
	const was = tally(baseline);
	const now = tally(current);
	const added = [];
	const fixed = [];
	for (const [line, count] of now) {
		const extra = count - (was.get(line) ?? 0);
		for (let i = 0; i < extra; i += 1) added.push(line);
	}
	for (const [line, count] of was) {
		const missing = count - (now.get(line) ?? 0);
		for (let i = 0; i < missing; i += 1) fixed.push(line);
	}

	console.log(`known ${baseline.length}   now ${current.length}`);
	if (added.length > 0) {
		console.log(`\nNEW ERRORS (${added.length}) - this is the thing that fails the gate:`);
		for (const line of added) console.log(`  + ${line}`);
		failed = true;
	}
	if (fixed.length > 0) {
		console.log(`\nfixed (${fixed.length}) - run \`npm run verify:accept\` to lock these in:`);
		for (const line of fixed.slice(0, 20)) console.log(`  - ${line}`);
		if (fixed.length > 20) console.log(`  ... and ${fixed.length - 20} more`);
	}
	if (added.length === 0 && fixed.length === 0) console.log('error set unchanged');
}

// ─── 2. Tests ────────────────────────────────────────────────────────────────

heading('tests');
const tests = run('node', ['--test', 'tests/'], { stdio: 'pipe' });
const testOut = `${tests.stdout || ''}${tests.stderr || ''}`;
const readCount = (label) => {
	const match = testOut.match(new RegExp(`^# ${label} (\\d+)$`, 'm'));
	return match ? Number(match[1]) : null;
};
const pass = readCount('pass');
const fail = readCount('fail');
console.log(`pass ${pass ?? '?'}   fail ${fail ?? '?'}`);
if (tests.status !== 0 || (fail ?? 1) > 0) {
	failed = true;
	// Only the failures, not the whole TAP stream.
	for (const line of testOut.split(/\r?\n/)) {
		if (/^\s*not ok /.test(line) || /^\s+error:/.test(line)) console.log(`  ${line.trim()}`);
	}
}

// ─── 3. Build ────────────────────────────────────────────────────────────────

if (FAST) {
	heading('build');
	console.log('skipped (--fast)');
} else {
	heading('build');
	const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fn-verify-'));
	const build = run('npx', ['vite', 'build', '--outDir', outDir, '--emptyOutDir'], { stdio: 'pipe' });
	if (build.status === 0) {
		console.log('ok');
	} else {
		console.log('FAILED');
		const out = `${build.stdout || ''}${build.stderr || ''}`;
		console.log(out.split(/\r?\n/).slice(-25).join('\n'));
		failed = true;
	}
	try {
		fs.rmSync(outDir, { recursive: true, force: true });
	} catch {
		// A locked file on Windows is not a verification failure.
	}
}

// ─── Verdict ─────────────────────────────────────────────────────────────────

const seconds = ((Date.now() - t0) / 1000).toFixed(0);
process.stdout.write(`\n${failed ? 'VERIFY FAILED' : 'VERIFY OK'} (${seconds}s)\n`);
process.exit(failed ? 1 : 0);
