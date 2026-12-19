'use strict';

// Loads the app's own note code (src/core/noteModel.ts and friends) into Node, so the demo's notes
// are built by the same functions the app uses. Copying the note layout in here instead would work
// right up until the layout changed, and then the demo would show off a broken app.
//
// Those modules reach React components and CSS on the way, which plain Node can't load. esbuild
// (already here, Vite brings it) bundles them with the styles and pictures left out. Packages stay
// outside the bundle so there is exactly one copy of Yjs in the process.

const path = require('node:path');
const fs = require('node:fs');
const { ROOT, DEMO_DIR } = require('./demoEnv.cjs');

function loadAppCode() {
	const outfile = path.join(DEMO_DIR, '.cache', 'app-code.cjs');
	fs.mkdirSync(path.dirname(outfile), { recursive: true });
	require('esbuild').buildSync({
		stdin: {
			contents: [
				"export { initTextNoteDoc, initChecklistNoteDoc, setNoteCreatedBy, setNoteTrashed, setNoteArchived } from './src/core/noteModel';",
				"export { getPlainTextFromRichJson } from './src/core/richText';",
				"export { createLabel } from './src/services/labelService';",
				"export { createCollection } from './src/services/collectionService';",
			].join('\n'),
			resolveDir: ROOT,
			loader: 'ts',
		},
		bundle: true,
		platform: 'node',
		format: 'cjs',
		packages: 'external',
		outfile,
		logLevel: 'error',
		loader: { '.css': 'empty', '.svg': 'empty', '.png': 'empty', '.webp': 'empty' },
		define: {
			'import.meta.env': '{}',
			'import.meta.url': '"file:///demo"',
			__APP_VERSION__: '"demo"',
			__BUILD_TAG__: '"demo"',
			__IS_DEV_BUILD__: 'false',
		},
	});
	// The bundle sits outside node_modules' usual lookup only if demo-data moves; today Node walks up
	// from demo-data/.cache to the repo root and finds the same packages the app uses.
	delete require.cache[outfile];
	return require(outfile);
}

module.exports = { loadAppCode };
