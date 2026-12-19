'use strict';

// npm run demo:save      keeps a copy of the demo: accounts, notes, photos, PDFs and drawings
// npm run demo:restore   puts that copy back, replacing what's there now
//
// There is one kept copy. Saving again replaces it.

const fs = require('node:fs');
const { DEMO_DB, SAVED_DB, DEMO_UPLOADS, SAVED_UPLOADS, RECORD_FILE, SAVED_RECORD_FILE, databaseExists, copyDatabase, isDemoServerUp } = require('./demoEnv.cjs');

function copyFolder(from, to) {
	const incoming = `${to}-incoming`;
	fs.rmSync(incoming, { recursive: true, force: true });
	fs.mkdirSync(incoming, { recursive: true });
	if (fs.existsSync(from)) fs.cpSync(from, incoming, { recursive: true });
	fs.rmSync(to, { recursive: true, force: true });
	fs.renameSync(incoming, to);
}

async function main() {
	const action = process.argv[2];
	if (action !== 'save' && action !== 'restore') throw new Error('Use: npm run demo:save or npm run demo:restore');
	// A database can't be copied while something is connected to it.
	if (await isDemoServerUp()) throw new Error('The demo is running. Stop it first (Ctrl+C in its window).');
	const saving = action === 'save';
	const from = saving ? DEMO_DB : SAVED_DB;
	if (!(await databaseExists(from))) throw new Error(saving ? 'There is no demo to save yet.' : 'You have not saved a copy yet.');
	await copyDatabase(from, saving ? SAVED_DB : DEMO_DB);
	copyFolder(saving ? DEMO_UPLOADS : SAVED_UPLOADS, saving ? SAVED_UPLOADS : DEMO_UPLOADS);
	const [record, recordCopy] = saving ? [RECORD_FILE, SAVED_RECORD_FILE] : [SAVED_RECORD_FILE, RECORD_FILE];
	fs.rmSync(recordCopy, { force: true });
	if (fs.existsSync(record)) fs.copyFileSync(record, recordCopy);
	console.log(saving ? 'Saved.' : 'Restored. Open it with: npm run demo');
}

main().catch((error) => {
	console.error(`\n${error.message}`);
	process.exit(1);
});
