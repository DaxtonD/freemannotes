'use strict';

// Starts the demo server: the built app in dist/ against the demo database.

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, demoEnv, isDemoServerUp } = require('./demoEnv.cjs');

const START_LIMIT_MS = 120_000;

function run(args, options) {
	return spawn(process.execPath, args, { cwd: ROOT, env: demoEnv(), ...options });
}

/** Creates the demo database if it's missing and brings it up to date with the code. */
function prepareDatabase() {
	return new Promise((resolve, reject) => {
		const child = run([path.join('server', 'dbInitCli.js')], { stdio: ['ignore', 'pipe', 'pipe'] });
		let output = '';
		child.stdout.on('data', (chunk) => { output += chunk; });
		child.stderr.on('data', (chunk) => { output += chunk; });
		child.on('error', reject);
		child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`Could not prepare the demo database:\n${output}`))));
	});
}

function requireBuild() {
	const index = path.join(ROOT, 'dist', 'index.html');
	if (!fs.existsSync(index)) throw new Error('There is no build to run yet. Run "npm run build" first.');
	return fs.statSync(index).mtime;
}

/** Starts the server and answers once it's serving. `stdio` is passed on to the process. */
async function startDemoServer({ stdio }) {
	requireBuild();
	if (await isDemoServerUp()) throw new Error('The demo is already running. Stop it first (Ctrl+C in its window).');
	await prepareDatabase();
	const child = run(['server.js'], { stdio });
	let exited = null;
	child.on('exit', (code) => { exited = code ?? 'a signal'; });
	const deadline = Date.now() + START_LIMIT_MS;
	while (!(await isDemoServerUp())) {
		if (exited !== null) throw new Error(`The demo server stopped while starting (exit ${exited}).`);
		if (Date.now() > deadline) {
			child.kill();
			throw new Error('The demo server never came up.');
		}
		await new Promise((resolve) => { setTimeout(resolve, 250); });
	}
	return child;
}

module.exports = { startDemoServer, requireBuild };
