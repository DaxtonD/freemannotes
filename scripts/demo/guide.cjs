'use strict';

// Writes demo-data/GUIDE.md: who to sign in as, and which notes are waiting for a picture. It holds
// the demo password, so it lives in demo-data/ where git can't see it.

const fs = require('node:fs');
const { GUIDE_FILE, DEMO_URL } = require('./demoEnv.cjs');

function writeGuide({ password, clients, signUpOrder, workspaces, notes }) {
	const groupsOf = (key) => Object.values(workspaces)
		.filter((workspace) => workspace.owner === key || workspace.members[key])
		.map((workspace) => workspace.name);
	const ownNotes = (key) => notes.filter((note) => note.workspaceId === clients[key].personalWorkspaceId).length;
	const sharedWith = (key) => notes.filter((note) => note.aliases[key]).length;

	const lines = [
		'# Freeman Notes demo',
		'',
		`Start it with \`npm run demo\`, then open ${DEMO_URL}. Everyone's password is \`${password}\`.`,
		'',
		'| Person | Email | Workspaces | Own notes | Shared with them |',
		'|---|---|---|---|---|',
		...signUpOrder.map((key) => {
			const client = clients[key];
			return `| ${client.name} | ${client.email} | ${['Personal', ...groupsOf(key)].join(', ')} | ${ownNotes(key)} | ${sharedWith(key)} |`;
		}),
		'',
		'Maya sees the most. Maya is also the instance admin.',
		'',
		'## Notes waiting for a photo, PDF or drawing',
		'',
		...notes.filter((note) => note.add).map((note) => `- **${note.title}** (${note.author.name}): ${note.add}`),
		'',
		'## Keeping your work',
		'',
		'- `npm run demo:save` keeps a copy of everything, photos and drawings included. Stop the demo first.',
		'- `npm run demo:restore` goes back to that copy.',
		'- `npm run demo:fill -- --start-over` wipes the demo and fills it again. It stops if you added anything.',
		'- After fixing a bug: `npm run build`, then `npm run demo`. No refill needed.',
		'',
	];
	fs.writeFileSync(GUIDE_FILE, lines.join('\n'));
}

module.exports = { writeGuide };
