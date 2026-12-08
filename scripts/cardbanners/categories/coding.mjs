// Coding: indented code drawn as token bars (no real text), line-number
// gutter, blinking cursor and big glowing curly braces. Terminal green.
import { g, f, rng } from '../lib.mjs';

const BRACE = 'M14,-60 C0,-60 -4,-52 -4,-40 V-14 C-4,-4 -8,0 -18,0 C-8,0 -4,4 -4,14 V40 C-4,52 0,60 14,60';
function braces(c, sw = 10) {
	const pair = (stroke, extra = '') => `
		<path d="${BRACE}" transform="translate(-44,0)" fill="none" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" ${extra}/>
		<path d="${BRACE}" transform="translate(44,0) scale(-1,1)" fill="none" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" ${extra}/>`;
	return `<g opacity="${c.glowOp}" filter="url(#glow)">${pair(g(c.brace))}</g>${pair(g(c.brace))}`;
}

function code(c) {
	const r = rng(8);
	const indents = [0, 1, 2, 3, 2, 1, 1];
	let gutter = '', toks = '';
	indents.forEach((ind, i) => {
		const y = 64 + i * 18;
		gutter += `<rect x="30" y="${y}" width="${i > 8 ? 14 : 8}" height="5" rx="2"/>`;
		let x = 70 + ind * 26;
		const n = 2 + Math.floor(r() * 3);
		for (let k = 0; k < n; k++) {
			const w = 16 + r() * 46, kind = k === 0 ? 'kw' : r() < 0.4 ? 'str' : 'tok';
			toks += `<rect x="${f(x)}" y="${y}" width="${f(w)}" height="6" rx="3" fill="${g(c[kind])}"/>`;
			x += w + 8;
		}
	});
	return `
		<g fill="${g(c.gutter)}" opacity="0.6">${gutter}</g>
		<path d="M54,56 V200" stroke="${g(c.gutter)}" stroke-width="1.2" opacity="0.4"/>
		<g opacity="0.85">${toks}</g>
		<rect x="70" y="${64 + 7 * 18}" width="10" height="14" fill="${g(c.kw)}" opacity="0.9"/>`;
}

export default {
	name: 'coding',
	ramp: {
		dark: ['#030F06', '#0A2912', '#145126', '#3CBE5E', '#C6FAD2'],
		light: ['#093416', '#28783E', '#6AC286', '#D5F1DD', '#F2FCF5'],
	},
	levels: {
		dark: { bg: 0.22, gutter: 0.36, kw: 0.66, str: 0.52, tok: 0.42, brace: 0.62, glowOp: 0.45 },
		light: { bg: 0.9, gutter: 0.66, kw: 0.36, str: 0.5, tok: 0.6, brace: 0.44, glowOp: 0.25 },
	},
	card: (c) => `${code(c)}<g transform="translate(650,116) scale(1.15)">${braces(c)}</g>`,
	icon: (c) => `<g transform="scale(0.48)">${braces(c, 14)}</g>`,
};
