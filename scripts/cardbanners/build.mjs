#!/usr/bin/env node
// Builds card banners into public/CardBanners/{Dark,Light}/. See README.md.
//   node scripts/cardbanners/build.mjs [category ...] [--out <dir>]
import { readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { render } from './lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const outIdx = args.indexOf('--out');
const OUT = outIdx >= 0 ? args.splice(outIdx, 2)[1] : join(here, '..', '..', 'public', 'CardBanners');
const only = new Set(args);

const files = readdirSync(join(here, 'categories')).filter((n) => n.endsWith('.mjs')).sort();
let built = 0;
for (const file of files) {
	const cat = (await import(pathToFileURL(join(here, 'categories', file)).href)).default;
	if (only.size && !only.has(cat.name)) continue;
	for (const theme of ['dark', 'light']) {
		const dir = join(OUT, theme === 'dark' ? 'Dark' : 'Light');
		mkdirSync(dir, { recursive: true });
		writeFileSync(join(dir, `${cat.name}.svg`), render(cat, theme, false));
		writeFileSync(join(dir, `${cat.name}W.svg`), render(cat, theme, true));
	}
	built++;
}
console.log(`built ${built} categor${built === 1 ? 'y' : 'ies'} (${built * 4} files) -> ${OUT}`);
