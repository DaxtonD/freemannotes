'use strict';

// Makes server/commonPasswords.txt from a list with one password per line:
//
//   node scripts/build-common-passwords.cjs 10k-most-common.txt
//
// The list in use is Passwords/Common-Credentials/10k-most-common.txt from SecLists. Only needed when
// changing the list. See server/commonPasswords.js for why it's hashes.

const fs = require('node:fs');
const path = require('node:path');
const { hashOf, wordsBehind } = require('../server/commonPasswords');

const source = process.argv[2];
if (!source) throw new Error('Which list? node scripts/build-common-passwords.cjs <file>');

const hashes = new Set();
for (const line of fs.readFileSync(source, 'utf8').split(/\r?\n/)) {
	for (const word of wordsBehind(line.trim())) hashes.add(hashOf(word));
}
const sorted = [...hashes].sort();
const rows = [];
for (let i = 0; i < sorted.length; i += 20) rows.push(sorted.slice(i, i + 20).join(' '));
const target = path.join(__dirname, '..', 'server', 'commonPasswords.txt');
fs.writeFileSync(target, `${rows.join('\n')}\n`);
console.log(`${sorted.length} written to ${target}`);
