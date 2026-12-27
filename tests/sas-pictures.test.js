'use strict';

// The 64 pictures two devices compare (src/components/Encryption/sasPictures.tsx). The check deals
// in numbers 0-63; this pins down that every number has a drawing and a name in every language,
// and that no two names in one language are the same, so the names can be reworded in the locale
// files without breaking the check.
//
// Run individually:  node --test tests/sas-pictures.test.js

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { SAS_PICTURE_KEYS, SasPicture, sasPictureNameKey } = require('../src/components/Encryption/sasPictures.tsx');
const { PICTURE_COUNT } = require('../src/core/crypto/sas.ts');

const srcDir = path.join(__dirname, '..', 'src');
const locales = {
	en: JSON.parse(fs.readFileSync(path.join(srcDir, 'locales', 'en.json'), 'utf8')),
	es: JSON.parse(fs.readFileSync(path.join(srcDir, 'locales', 'es.json'), 'utf8')),
};

// Same reading as tests/i18n-key-resolution.test.js: the object literal itself, evaluated.
function readFallbackMessages() {
	const source = fs.readFileSync(path.join(srcDir, 'core', 'i18n.tsx'), 'utf8');
	const declIdx = source.indexOf('const FALLBACK_MESSAGES');
	assert.notEqual(declIdx, -1);
	const openIdx = source.indexOf('{', declIdx);
	let depth = 0;
	for (let i = openIdx; i < source.length; i += 1) {
		if (source[i] === '{') depth += 1;
		else if (source[i] === '}' && --depth === 0) return vm.runInNewContext(`(${source.slice(openIdx, i + 1)})`);
	}
	throw new Error('could not find the end of FALLBACK_MESSAGES');
}

describe('the 64 pictures', () => {
	it('has one drawing per number the check can pick, each with its own key', () => {
		assert.equal(SAS_PICTURE_KEYS.length, PICTURE_COUNT);
		assert.equal(new Set(SAS_PICTURE_KEYS).size, PICTURE_COUNT);
		assert.equal(sasPictureNameKey(35), 'sasPicture.lambda');
	});

	it('draws every number, and nothing for one the check never picks', () => {
		for (let index = 0; index < PICTURE_COUNT; index += 1) {
			const markup = renderToStaticMarkup(React.createElement(SasPicture, { index, label: `picture ${index}` }));
			assert.match(markup, /^<svg [^>]*role="img"[^>]*aria-label="picture \d+"/, `picture ${index}`);
			assert.ok(markup.length > 120, `picture ${index} has a drawing`);
		}
		for (const index of [-1, 64, 1.5, Number.NaN]) {
			assert.equal(renderToStaticMarkup(React.createElement(SasPicture, { index, label: 'x' })), '');
		}
	});

	const fallback = readFallbackMessages();
	for (const [language, dictionary] of [['en', locales.en], ['es', locales.es], ['fallback', fallback]]) {
		it(`names every picture in ${language}, no two the same`, () => {
			const names = SAS_PICTURE_KEYS.map((key) => dictionary.sasPicture?.[key]);
			names.forEach((name, index) => {
				assert.equal(typeof name, 'string', `${language}: ${SAS_PICTURE_KEYS[index]} has no name`);
				assert.ok(name.trim().length > 0, `${language}: ${SAS_PICTURE_KEYS[index]} is blank`);
			});
			const seen = new Map();
			for (const [index, name] of names.entries()) {
				const folded = name.trim().toLocaleLowerCase();
				assert.ok(!seen.has(folded), `${language}: ${SAS_PICTURE_KEYS[index]} and ${seen.get(folded)} are both "${name}"`);
				seen.set(folded, SAS_PICTURE_KEYS[index]);
			}
			assert.deepEqual(Object.keys(dictionary.sasPicture).sort(), [...SAS_PICTURE_KEYS].sort(), `${language}: no names for pictures that don't exist`);
		});
	}

	it('falls back to the English names', () => {
		// Through JSON: the fallback object comes from another VM context, with its own Object prototype.
		assert.deepEqual(JSON.parse(JSON.stringify(fallback.sasPicture)), locales.en.sasPicture);
	});
});
