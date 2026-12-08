// Gaming: the lambda-in-a-ring easter egg (kept by request), scratched
// industrial surface and hazard stripes (card only). Half-Life orange.
import { g, rng, f, hazard } from '../lib.mjs';

// ring + lambda, centred on 0,0, outer radius ~86
function lambda(c) {
	const L = 'M-30,-46 Q-14,-52 -6,-36 L30,42 L42,42';
	const leg = 'M-3,-18 L-32,42';
	const art = (stroke, extra = '') => `
		<circle r="74" fill="none" stroke="${stroke}" stroke-width="15" ${extra}/>
		<path d="${L}" fill="none" stroke="${stroke}" stroke-width="16" stroke-linecap="round" stroke-linejoin="round" ${extra}/>
		<path d="${leg}" fill="none" stroke="${stroke}" stroke-width="16" stroke-linecap="round" ${extra}/>`;
	return `
		<g transform="translate(6,9)" opacity="${c.shadowOp}" filter="url(#tight)">${art(g(c.shadow))}</g>
		${art(g(c.logo))}
		<g opacity="0.35" filter="url(#paperTex)">${art('#000')}</g>
		<path d="M-56,-46 A74,74 0 0 1 -20,-71" fill="none" stroke="${g(c.logoHi)}" stroke-width="4" stroke-linecap="round" opacity="0.6"/>`;
}

function streaks(c, W) {
	const r = rng(17);
	let s = '';
	for (let i = 0; i < 16; i++) { const y = f(r() * 230), x = f(r() * W * 0.6), w = f(60 + r() * 260); s += `<rect x="${x}" y="${y}" width="${w}" height="${f(1 + r() * 2)}"/>`; }
	return `<g fill="${g(c.streak)}" opacity="0.35">${s}</g>`;
}

export default {
	name: 'gaming',
	ramp: {
		dark: ['#140701', '#3A1904', '#7C3A0A', '#E57C24', '#FFDDB2'],
		light: ['#4A1E05', '#A24E10', '#E5914A', '#F9E2CC', '#FEF7F0'],
	},
	levels: {
		dark: { bg: 0.24, streak: 0.34, hazard: 0.46, hazardOp: 0.6, logo: 0.6, logoHi: 0.8, shadow: 0.03, shadowOp: 0.6 },
		light: { bg: 0.9, streak: 0.8, hazard: 0.64, hazardOp: 0.6, logo: 0.5, logoHi: 0.72, shadow: 0.45, shadowOp: 0.4 },
	},
	card: (c) => `
		${streaks(c, 800)}
		${hazard(c, 0, 184, 280, 22)}
		<g transform="translate(640,116) scale(1.05)">${lambda(c)}</g>`,
	icon: (c) => `<g transform="scale(0.47)">${lambda(c)}</g>`,
};
