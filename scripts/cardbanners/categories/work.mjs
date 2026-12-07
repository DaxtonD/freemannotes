// Work: HUD terminal frame with a >_ prompt and log lines, a keyboard
// angled across the right. Slate blue.
import { g, f, rng } from '../lib.mjs';

// Keyboard in local coords: 300x150 body, top-left at 0,0.
function keyboard(c) {
	let keys = '';
	const kw = 22, kh = 20, gap = 4;
	for (let row = 0; row < 4; row++) {
		const off = [0, 6, 12, 2][row];
		for (let i = 0; i < 11; i++) {
			const x = 16 + off + i * (kw + gap), y = 18 + row * (kh + gap + 2);
			if (x + kw > 286) continue;
			keys += `<rect x="${x}" y="${y + 2}" width="${kw}" height="${kh}" rx="3" fill="${g(c.keySide)}"/><rect x="${x}" y="${y}" width="${kw}" height="${kh - 2}" rx="3" fill="${g(c.key)}"/>`;
		}
	}
	keys += `<rect x="80" y="${18 + 4 * 26 + 2}" width="130" height="18" rx="3" fill="${g(c.keySide)}"/><rect x="80" y="${18 + 4 * 26}" width="130" height="16" rx="3" fill="${g(c.key)}"/>`;
	return `
		<rect x="0" y="6" width="300" height="150" rx="14" fill="${g(c.kbEdge)}"/>
		<rect x="0" y="0" width="300" height="150" rx="14" fill="${g(c.kb)}"/>
		<rect x="6" y="6" width="288" height="138" rx="10" fill="none" stroke="${g(c.kbRim)}" stroke-width="1.5" opacity="0.6"/>
		${keys}`;
}

function terminal(c) {
	const r = rng(13);
	let lines = '';
	for (let i = 0; i < 5; i++) {
		let x = 40;
		const y = 160 + i * 13;
		while (x < 250 + r() * 80) { const w = 8 + r() * 34; lines += `<rect x="${f(x)}" y="${y}" width="${f(w)}" height="4" rx="2"/>`; x += w + 6; }
	}
	return `
	<g fill="none" stroke="${g(c.frame)}" stroke-width="2" opacity="0.8">
		<path d="M18,250 V80 Q18,70 28,70 H780"/>
		<path d="M18,92 H780" opacity="0.5"/>
	</g>
	<g fill="${g(c.frame)}" opacity="0.7"><circle cx="32" cy="81" r="3"/><circle cx="44" cy="81" r="3"/><circle cx="56" cy="81" r="3"/></g>
	<g fill="none" stroke="${g(c.prompt)}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">
		<path d="M40,112 L58,124 L40,136"/><path d="M68,138 H96"/>
	</g>
	<g fill="${g(c.textLine)}" opacity="0.7">${lines}</g>`;
}

export default {
	name: 'work',
	ramp: {
		dark: ['#060A16', '#141E38', '#2C406E', '#6C86C0', '#D6E0F7'],
		light: ['#18233E', '#43598A', '#899DC6', '#DDE4F3', '#F6F8FD'],
	},
	levels: {
		dark: {
			bg: 0.22, frame: 0.44, prompt: 0.72, textLine: 0.38, shadow: 0.03, shadowOp: 0.65,
			kb: 0.14, kbEdge: 0.07, kbRim: 0.26, key: 0.32, keySide: 0.2,
		},
		light: {
			bg: 0.9, frame: 0.6, prompt: 0.36, textLine: 0.72, shadow: 0.45, shadowOp: 0.4,
			kb: 0.42, kbEdge: 0.3, kbRim: 0.56, key: 0.84, keySide: 0.62,
		},
	},
	card: (c) => `
		${terminal(c)}
		<g transform="translate(560,14) rotate(-14) translate(16,18)" opacity="${c.shadowOp}" filter="url(#soft)"><rect width="300" height="156" rx="14" fill="${g(c.shadow)}"/></g>
		<g transform="translate(560,14) rotate(-14)">${keyboard(c)}</g>`,
	icon: (c) => `
		<g transform="rotate(-14) scale(0.32) translate(-150,-78)">
			<g transform="translate(12,14)" opacity="${c.shadowOp}" filter="url(#soft)"><rect width="300" height="156" rx="14" fill="${g(c.shadow)}"/></g>
			${keyboard(c)}
		</g>`,
};
