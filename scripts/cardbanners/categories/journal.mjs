// Journal: open notebook with handwritten pages and a pen lying across the
// right page. Leather tan.
import { g, f, rng } from '../lib.mjs';

// Open book in local coords: spine at x=0, pages ~180 wide each, top y=0.
function book(c, { h = 250, lines = 12, k = 1 } = {}) {
	const r = rng(31);
	const L = `M0,10 C-50,-2 -120,-6 -180,4 L-184,${h} C-120,${h - 8} -50,${h - 4} 0,${h + 8} Z`;
	const R = `M0,10 C50,-2 120,-6 180,4 L184,${h} C120,${h - 8} 50,${h - 4} 0,${h + 8} Z`;
	let ink = '';
	for (let side of [-1, 1]) for (let i = 0; i < lines; i++) {
		const y = 32 + i * ((h - 50) / lines);
		const x0 = side < 0 ? -168 : 16, len = 120 + r() * 26;
		let d = `M${x0},${f(y)}`;
		for (let x = 0; x < len; x += 12) d += ` q3,${f(-3 - r() * 3)} 6,0 t6,0`;
		ink += `<path d="${d}"/>`;
	}
	return `
		<path d="M-196,-4 H196 V${h + 18} H-196 Z" transform="translate(10,12)" fill="${g(c.shadow)}" opacity="${c.shadowOp}" filter="url(#soft)"/>
		<path d="M-194,-2 C-120,-10 -50,-6 0,4 C50,-6 120,-10 194,-2 L196,${h + 14} C120,${h + 6} 50,${h + 10} 0,${h + 18} C-50,${h + 10} -120,${h + 6} -196,${h + 14} Z" fill="${g(c.cover)}"/>
		<path d="${L}" fill="${g(c.page)}"/><path d="${R}" fill="${g(c.page)}"/>
		<path d="${L}" filter="url(#paperTex)" opacity="0.1"/><path d="${R}" filter="url(#paperTex)" opacity="0.1"/>
		<path d="M-22,8 C-12,10 -4,12 0,10 V${h + 8} C-4,${h + 10} -12,${h + 8} -22,${h + 6} Z" fill="${g(c.gutter)}" opacity="0.6"/>
		<path d="M22,8 C12,10 4,12 0,10 V${h + 8} C4,${h + 10} 12,${h + 8} 22,${h + 6} Z" fill="${g(c.gutter)}" opacity="0.6"/>
		<g fill="none" stroke="${g(c.ink)}" stroke-width="${f(1.8 * k)}" stroke-linecap="round" opacity="0.65">${ink}</g>`;
}

function pen(c) {
	return `
		<g transform="translate(6,8)" opacity="${c.shadowOp}" filter="url(#tight)"><rect x="-8" y="-120" width="16" height="230" rx="8" fill="${g(c.shadow)}"/></g>
		<rect x="-8" y="-120" width="16" height="200" rx="8" fill="${g(c.pen)}"/>
		<path d="M-8,78 L0,112 L8,78 Z" fill="${g(c.penTip)}"/>
		<rect x="-3" y="-112" width="5" height="70" rx="2.5" fill="${g(c.penHi)}" opacity="0.5"/>
		<rect x="6" y="-110" width="6" height="64" rx="3" fill="${g(c.clip)}"/>`;
}

export default {
	name: 'journal',
	ramp: {
		dark: ['#120C05', '#33230E', '#664824', '#C29A66', '#F7E7CC'],
		light: ['#3E2A10', '#80602C', '#C2A178', '#F0E4D1', '#FCF8F1'],
	},
	levels: {
		dark: {
			bg: 0.24, cover: 0.16, page: 0.48, gutter: 0.3, ink: 0.24, shadow: 0.03, shadowOp: 0.6,
			pen: 0.14, penTip: 0.5, penHi: 0.4, clip: 0.56,
		},
		light: {
			bg: 0.9, cover: 0.42, page: 0.98, gutter: 0.8, ink: 0.48, shadow: 0.45, shadowOp: 0.4,
			pen: 0.3, penTip: 0.7, penHi: 0.6, clip: 0.72,
		},
	},
	card: (c) => `
		<g transform="translate(610,22) rotate(-6)">${book(c)}</g>
		<g transform="translate(752,128) rotate(14)">${pen(c)}</g>`,
	icon: (c) => `
		<g transform="translate(-4,-30) scale(0.25)">${book(c, { h: 200, lines: 7, k: 2.6 })}</g>
		<g transform="translate(36,4) rotate(14) scale(0.32)">${pen(c)}</g>`,
};
