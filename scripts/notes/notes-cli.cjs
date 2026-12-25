#!/usr/bin/env node
'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Reads and writes the notes in one Freeman Notes workspace with an access key (made in
// Preferences → Access keys). Written so Claude can keep test checklists in the app, but it works
// for anybody with a key.
//
//   node scripts/notes/notes-cli.cjs list
//   node scripts/notes/notes-cli.cjs read <noteId> [--images <folder>]
//   node scripts/notes/notes-cli.cjs create --title "Title" [--checklist] [--file note.md]
//   node scripts/notes/notes-cli.cjs update <noteId> --replace|--append [--title "Title"] [--file note.md]
//
// Without --file, the Markdown is read from stdin. A checklist is written as task lines
// ("- [ ] Do the thing"); any other line in a checklist becomes an unticked item.
//
// The key file holds two lines, the server's address and the key:
//     https://notes.example.com
//     fnk_...
// It lives outside the repo: FREEMAN_NOTES_KEY_FILE, or ~/.freemannotes/access-key. The key is never
// printed or logged by this script. Keep the file to yourself: it's as good as the account it
// belongs to, for that one workspace.
// ─────────────────────────────────────────────────────────────────────────────

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DEFAULT_KEY_FILE = path.join(os.homedir(), '.freemannotes', 'access-key');

function fail(message) {
	process.stderr.write(`${message}\n`);
	process.exit(1);
}

function readKeyFile() {
	const file = process.env.FREEMAN_NOTES_KEY_FILE || DEFAULT_KEY_FILE;
	let text;
	try {
		text = fs.readFileSync(file, 'utf8');
	} catch {
		fail(`No key file at ${file}. Make a key in Preferences → Access keys and save it there (the server address on the first line, the key on the second).`);
	}
	const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
	const key = lines.find((line) => line.startsWith('fnk_'));
	const address = process.env.FREEMAN_NOTES_URL || lines.find((line) => /^https?:\/\//i.test(line));
	if (!key) fail(`${file} has no key in it (a line starting with fnk_).`);
	if (!address) fail(`${file} has no server address in it (a line starting with https://).`);
	let origin;
	try {
		origin = new URL(address).origin;
	} catch {
		fail(`${file}: "${address}" isn't an address.`);
	}
	if (origin.startsWith('http://') && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(origin)) {
		fail('The key would be sent unencrypted. Use the https:// address.');
	}
	return { key, origin };
}

let codec = null;
function loadCodec() {
	if (!codec) {
		const { bundleClient } = require('../testing/bundleClient.cjs');
		codec = bundleClient(`export * from './scripts/notes/noteCodec';`);
	}
	return codec;
}

function parseArgs(argv) {
	const positional = [];
	const flags = {};
	for (let index = 0; index < argv.length; index += 1) {
		const arg = argv[index];
		if (!arg.startsWith('--')) {
			positional.push(arg);
			continue;
		}
		const name = arg.slice(2);
		if (['checklist', 'replace', 'append'].includes(name)) flags[name] = true;
		else flags[name] = argv[++index];
	}
	return { positional, flags };
}

async function call(server, method, route, body) {
	let response;
	try {
		response = await fetch(`${server.origin}${route}`, {
			method,
			headers: {
				Authorization: `Bearer ${server.key}`,
				Accept: 'application/json',
				'User-Agent': 'freeman-notes-cli',
				...(body ? { 'Content-Type': 'application/json' } : {}),
			},
			body: body ? JSON.stringify(body) : undefined,
		});
	} catch (error) {
		fail(`Could not reach ${server.origin}: ${error?.cause?.code || error?.message || error}`);
	}
	if (route.startsWith('/api/key/images/') && response.ok) return Buffer.from(await response.arrayBuffer());
	const text = await response.text();
	let answer = null;
	try {
		answer = JSON.parse(text);
	} catch {
		// Something in between (a proxy, a firewall) answered instead of the app.
	}
	if (!response.ok) {
		fail(answer?.error
			? `${response.status} ${answer.code || ''}: ${answer.error}`.replace(/ : /, ': ')
			: `${response.status}: the server answered with something other than the app (${text.slice(0, 200).replace(/\s+/g, ' ')})`);
	}
	if (!answer) fail(`The server answered with something other than the app: ${text.slice(0, 200).replace(/\s+/g, ' ')}`);
	return answer;
}

function readMarkdown(flags) {
	if (flags.file) {
		try {
			return fs.readFileSync(flags.file, 'utf8');
		} catch {
			fail(`Can't read ${flags.file}.`);
		}
	}
	if (process.stdin.isTTY) fail('Give the Markdown with --file, or pipe it in.');
	return fs.readFileSync(0, 'utf8');
}

/**
 * What `read` prints can be edited and sent back: its comment lines are dropped, and a first
 * "# Heading" is the title rather than part of the text.
 */
function splitTitle(markdown) {
	const lines = markdown.replace(/\r\n/g, '\n').split('\n');
	while (lines.length > 0 && (!lines[0].trim() || /^<!--.*-->$/.test(lines[0].trim()))) lines.shift();
	const heading = /^#\s+(.+?)\s*#*\s*$/.exec(lines[0] ?? '');
	if (!heading) return { title: null, body: lines.join('\n') };
	lines.shift();
	return { title: heading[1], body: lines.join('\n').replace(/^\n+/, '') };
}

const extensionFor =(mimeType) => ({ 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'image/heic': '.heic' }[mimeType] || '');

async function main() {
	const [command, ...rest] = process.argv.slice(2);
	const { positional, flags } = parseArgs(rest);
	if (!command || command === 'help' || command === '--help') {
		process.stdout.write([
			'node scripts/notes/notes-cli.cjs list',
			'node scripts/notes/notes-cli.cjs read <noteId> [--images <folder>]',
			'node scripts/notes/notes-cli.cjs create --title "Title" [--checklist] [--file note.md]',
			'node scripts/notes/notes-cli.cjs update <noteId> --replace|--append [--title "Title"] [--file note.md]',
			`Key file: FREEMAN_NOTES_KEY_FILE, or ${DEFAULT_KEY_FILE} (server address, then the key).`,
			'',
		].join('\n'));
		return;
	}
	const server = readKeyFile();

	if (command === 'list') {
		const { notes } = await call(server, 'GET', '/api/key/notes');
		for (const note of notes) {
			const tags = [note.type, note.mine ? 'mine' : null, note.archived ? 'archived' : null, note.imageCount ? `${note.imageCount} photo${note.imageCount === 1 ? '' : 's'}` : null].filter(Boolean).join(', ');
			process.stdout.write(`${note.noteId}  ${note.updatedAt?.slice(0, 16).replace('T', ' ') ?? '                '}  ${note.title || '(no title)'}  [${tags}]\n`);
		}
		process.stdout.write(`${notes.length} note${notes.length === 1 ? '' : 's'}\n`);
		return;
	}

	if (command === 'read') {
		const noteId = positional[0] || fail('Which note? read <noteId>');
		const note = await call(server, 'GET', `/api/key/notes/${encodeURIComponent(noteId)}`);
		const markdown = note.type === 'drawing' ? `# ${note.title}\n\n(A drawing: there is no text to show.)\n` : loadCodec().noteStateToMarkdown(note.state);
		process.stdout.write(`<!-- note ${note.noteId} | ${note.type}${note.mine ? ' | mine' : ''} | updated ${note.updatedAt ?? '?'} -->\n`);
		process.stdout.write(markdown);
		if (note.images.length > 0) {
			process.stdout.write(`\n<!-- ${note.images.length} photo${note.images.length === 1 ? '' : 's'} -->\n`);
			for (const image of note.images) {
				let line = `- photo ${image.id}${image.fileName ? ` (${image.fileName})` : ''}`;
				if (flags.images) {
					fs.mkdirSync(flags.images, { recursive: true });
					const file = path.join(flags.images, `${image.id}${extensionFor(image.mimeType)}`);
					fs.writeFileSync(file, await call(server, 'GET', `/api/key/images/${image.id}`));
					line += ` saved to ${file}`;
				}
				process.stdout.write(`${line}\n`);
				if (image.ocrText) process.stdout.write(`  text in the photo: ${image.ocrText.replace(/\s+/g, ' ').trim()}\n`);
			}
		}
		if (note.documents.length > 0) {
			process.stdout.write(`<!-- documents: ${note.documents.map((document) => document.name || document.id).join(', ')} -->\n`);
		}
		return;
	}

	if (command === 'create') {
		const { title: heading, body } = splitTitle(readMarkdown(flags));
		const title = String(flags.title ?? heading ?? '').trim() || fail('A new note needs --title, or a "# Title" first line.');
		const kind = flags.checklist ? 'checklist' : 'text';
		const state = loadCodec().newNoteState(kind, title, body);
		const made = await call(server, 'POST', '/api/key/notes', { state });
		process.stdout.write(`Made ${made.type} ${made.noteId}: ${made.title}\n`);
		return;
	}

	if (command === 'update') {
		const noteId = positional[0] || fail('Which note? update <noteId> --replace|--append');
		if (flags.replace === flags.append && flags.title == null) fail('Say --replace or --append (or just --title to rename).');
		const sent = flags.replace || flags.append ? splitTitle(readMarkdown(flags)) : { title: null, body: undefined };
		// A heading is only taken as the title on a replace: on an append it's part of what's added.
		const title = flags.title ?? (flags.replace ? sent.title : null) ?? undefined;
		const markdown = flags.append && sent.title ? `# ${sent.title}\n\n${sent.body}` : sent.body;
		const note = await call(server, 'GET', `/api/key/notes/${encodeURIComponent(noteId)}`);
		const update = loadCodec().changeNote(note.state, { title, markdown, mode: flags.append ? 'append' : 'replace' });
		const changed = await call(server, 'POST', `/api/key/notes/${encodeURIComponent(noteId)}/update`, { update });
		process.stdout.write(`Changed ${changed.noteId}: ${changed.title}\n`);
		return;
	}

	fail(`Unknown command "${command}". Try: list, read, create, update.`);
}

main().catch((error) => fail(error?.stack || String(error)));
