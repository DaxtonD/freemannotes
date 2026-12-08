// Finance: calculator tilted over a long till receipt, ledger columns and a
// small bar chart (card only). Money gold-olive.
import { g, f, rng } from '../lib.mjs';

// Calculator in local coords: body 150x210 centred on 0,0.
function calculator(c) {
	let keys = '';
	for (let r = 0; r < 5; r++) for (let k = 0; k < 4; k++) {
		const x = -58 + k * 30, y = -18 + r * 28;
		const fill = k === 3 ? c.keyOp : c.key;
		keys += `<rect x="${x}" y="${y + 2}" width="24" height="20" rx="4" fill="${g(c.keySide)}"/><rect x="${x}" y="${y}" width="24" height="19" rx="4" fill="${g(fill)}"/>`;
	}
	// display digits as 7-segment-ish bars (no text)
	let digits = '';
	for (let i = 0; i < 5; i++) { const x = 4 + i * 11; digits += `<path d="M${x},-66 h7 M${x + 7},-66 v8 M${x},-58 h7 M${x},-58 v8 M${x},-50 h7" />`; }
	return `
		<rect x="-75" y="-105" width="150" height="210" rx="16" transform="translate(4,6)" fill="${g(c.bodyEdge)}"/>
		<rect x="-75" y="-105" width="150" height="210" rx="16" fill="${g(c.body)}"/>
		<rect x="-60" y="-88" width="120" height="50" rx="6" fill="${g(c.display)}"/>
		<g fill="none" stroke="${g(c.digit)}" stroke-width="2.2" stroke-linecap="round" opacity="0.85">${digits}</g>
		<rect x="-60" y="-32" width="120" height="8" rx="4" fill="${g(c.bodyHi)}" opacity="0.5"/>
		${keys}`;
}

function receipt(c) {
	const r = rng(21);
	let lines = '';
	for (let i = 0; i < 14; i++) {
		const y = 22 + i * 16;
		lines += `<rect x="14" y="${y}" width="${f(40 + r() * 50)}" height="4" rx="2"/><rect x="${f(118 + r() * 10)}" y="${y}" width="${f(20 + r() * 10)}" height="4" rx="2"/>`;
	}
	let zig = 'M0,0 H160 V280';
	for (let x = 160; x > 0; x -= 10) zig += ` L${x - 5},288 L${x - 10},280`;
	return `
		<path d="${zig} Z" fill="${g(c.paper)}"/>
		<path d="${zig} Z" filter="url(#paperTex)" opacity="0.1"/>
		<g fill="${g(c.ink)}" opacity="0.6">${lines}</g>
		<rect x="14" y="252" width="132" height="2" fill="${g(c.ink)}" opacity="0.6"/>`;
}

function ledger(c) {
	const r = rng(5);
	let rows = '';
	for (let i = 0; i < 9; i++) {
		const y = 88 + i * 12;
		rows += `<rect x="24" y="${y}" width="${f(50 + r() * 70)}" height="3" rx="1.5"/><rect x="${f(196 + r() * 10)}" y="${y}" width="${f(22 + r() * 14)}" height="3" rx="1.5"/>`;
	}
	return `<g fill="${g(c.ledger)}" opacity="0.55">${rows}</g>
		<path d="M20,78 H250" stroke="${g(c.ledger)}" stroke-width="1.2" opacity="0.5"/>`;
}

const chart = (c) => `<g fill="${g(c.ledger)}" opacity="0.6">
		${[0, 1, 2, 3, 4, 5].map((i) => { const h = 12 + i * 8 + (i % 2) * 6; return `<rect x="${704 + i * 12}" y="${212 - h}" width="7" height="${h}"/>`; }).join('')}
	</g>`;

export default {
	name: 'finance',
	ramp: {
		dark: ['#0E0C03', '#29240A', '#544A1A', '#AA9B4E', '#F1E9C2'],
		light: ['#2E2A0E', '#6A6230', '#ADA26C', '#ECE6CA', '#FBF9EF'],
	},
	levels: {
		dark: {
			bg: 0.24, ledger: 0.48, paper: 0.58, ink: 0.3, shadow: 0.03, shadowOp: 0.6,
			body: 0.31, bodyEdge: 0.14, bodyHi: 0.44, display: 0.5, digit: 0.2, key: 0.46, keyOp: 0.6, keySide: 0.32,
		},
		light: {
			bg: 0.9, ledger: 0.62, paper: 0.98, ink: 0.5, shadow: 0.45, shadowOp: 0.4,
			body: 0.42, bodyEdge: 0.3, bodyHi: 0.56, display: 0.8, digit: 0.36, key: 0.84, keyOp: 0.7, keySide: 0.64,
		},
	},
	card: (c) => `
		${ledger(c)}${chart(c)}
		<g transform="translate(560,-34) rotate(-12)">
			<g transform="translate(10,12)" opacity="${c.shadowOp}" filter="url(#soft)"><rect width="160" height="288" fill="${g(c.shadow)}"/></g>
			${receipt(c)}
		</g>
		<g transform="translate(560,170) rotate(24)">
			<g transform="translate(12,16)" opacity="${c.shadowOp}" filter="url(#soft)"><rect x="-75" y="-105" width="150" height="210" rx="16" fill="${g(c.shadow)}"/></g>
			${calculator(c)}
		</g>`,
	icon: (c) => `
		<g transform="rotate(20) scale(0.32)">
			<g transform="translate(12,16)" opacity="${c.shadowOp}" filter="url(#soft)"><rect x="-75" y="-105" width="150" height="210" rx="16" fill="${g(c.shadow)}"/></g>
			${calculator(c)}
		</g>`,
};
