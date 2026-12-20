'use strict';

// Loads client code (src/) in Node the way Vite would put it together, for tests.
//
// Most tests require a .ts file straight through ts-node, and that's still the first choice. It
// stops working for anything that reaches richText.ts or noteModel.ts: an ESM/CJS wall and a
// require cycle (tests/checklist-convergence.test.js has the story). Bundling first gets past
// both, so the importer and exporter can be tested with the app's real note schema instead of a
// copy of it.

const Module = require('node:module');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');

/** @param {string} entry - A TypeScript snippet that re-exports what the test needs, with paths relative to the repo root. */
function bundleClient(entry) {
	const result = require('esbuild').buildSync({
		stdin: { contents: entry, resolveDir: ROOT, loader: 'ts' },
		bundle: true,
		write: false,
		platform: 'node',
		format: 'cjs',
		packages: 'external',
		logLevel: 'error',
		loader: { '.css': 'empty', '.module.css': 'empty', '.svg': 'empty', '.png': 'empty', '.webp': 'empty' },
		define: {
			'import.meta.env': '{}',
			'import.meta.url': '"file:///test"',
			__APP_VERSION__: '"test"',
			__BUILD_TAG__: '"test"',
			__IS_DEV_BUILD__: 'false',
		},
	});
	// Pretend the bundle is a file in the repo root, so its packages resolve from our node_modules.
	const loaded = new Module(path.join(ROOT, 'test-bundle.cjs'), module);
	loaded.filename = path.join(ROOT, 'test-bundle.cjs');
	loaded.paths = Module._nodeModulePaths(ROOT);
	loaded._compile(result.outputFiles[0].text, loaded.filename);
	return loaded.exports;
}

module.exports = { bundleClient, ROOT };
