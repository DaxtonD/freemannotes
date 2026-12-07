// Calendar: month grid with segment-style day numbers (no letters, so it
// works in every language), today circled by hand, hazard stripes (card).
// List icon: a calendar page with binder rings. Warm orange-red.
import { g, f, hazard } from '../lib.mjs';

// 7-segment digits: segments a b c d e f g
const SEG = { 0: 'abcdef', 1: 'bc', 2: 'abdeg', 3: 'abcdg', 4: 'bcfg', 5: 'acdfg', 6: 'acdefg', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg' };
function digit(n, x, y, w = 8, h = 14) {
	const hh = h / 2, P = {
		a: `M${x},${y} h${w}`, b: `M${x + w},${y} v${hh}`, c: `M${x + w},${y + hh} v${hh}`,
		d: `M${x},${y + h} h${w}`, e: `M${x},${y + hh} v${hh}`, f: `M${x},${y} v${hh}`, g: `M${x},${y + hh} h${w}`,
	};
	return SEG[n].split('').map((s) => P[s]).join(' ');
}
const number = (n, cx, cy) => {
	const s = String(n), w = 8, gap = 4, total = s.length * w + (s.length - 1) * gap;
	return s.split('').map((d, i) => digit(+d, f(cx - total / 2 + i * (w + gap)), cy - 7)).join(' ');
};

function month(c) {
	const x0 = 424, cw = 52, y0 = 30, rh = 48;
	let lines = '', nums = '', heads = '';
	for (let i = 0; i <= 7; i++) lines += `M${x0 + i * cw},${y0 + 14} V${y0 + 14 + rh * 4}`;
	for (let j = 0; j <= 4; j++) lines += ` M${x0},${y0 + 14 + j * rh} H${x0 + cw * 7}`;
	for (let i = 0; i < 7; i++) heads += `<rect x="${x0 + i * cw + 20}" y="${y0}" width="12" height="4" rx="2"/>`;
	let day = 1;
	for (let r = 0; r < 4; r++) for (let k = 0; k < 7; k++) {
		if (r === 0 && k < 3) continue;
		if (day > 25) break;
		nums += number(day, x0 + k * cw + cw / 2, y0 + 14 + r * rh + rh / 2) + ' ';
		day++;
	}
	return `
		<path d="${lines}" fill="none" stroke="${g(c.line)}" stroke-width="1.4" opacity="0.6"/>
		<g fill="${g(c.head)}" opacity="0.8">${heads}</g>
		<path d="${nums}" fill="none" stroke="${g(c.num)}" stroke-width="2" stroke-linecap="round" opacity="0.85"/>
		<path d="M${x0 + 2 * cw + 6},${y0 + 14 + rh + 26} c-2,-18 18,-22 30,-16 c14,6 10,26 -6,30 c-12,3 -26,-2 -26,-14" fill="none" stroke="${g(c.circle)}" stroke-width="3" stroke-linecap="round"/>`;
}

// calendar page icon, ~96x84 centred
function page(c) {
	let cells = '';
	for (let r = 0; r < 3; r++) for (let k = 0; k < 4; k++) {
		const hot = r === 1 && k === 2;
		cells += `<rect x="${-36 + k * 19}" y="${-2 + r * 15}" width="14" height="11" rx="2" fill="${g(hot ? c.circle : c.cell)}"/>`;
	}
	return `
		<rect x="-46" y="-30" width="92" height="76" rx="8" transform="translate(5,8)" fill="${g(c.shadow)}" opacity="${c.shadowOp}" filter="url(#tight)"/>
		<rect x="-46" y="-30" width="92" height="76" rx="8" fill="${g(c.paper)}"/>
		<path d="M-46,-12 V-22 a8,8 0 0 1 8,-8 h76 a8,8 0 0 1 8,8 V-12 Z" fill="${g(c.band)}"/>
		${cells}
		<rect x="-26" y="-42" width="8" height="22" rx="4" fill="${g(c.ring)}"/><rect x="18" y="-42" width="8" height="22" rx="4" fill="${g(c.ring)}"/>`;
}

export default {
	name: 'calendar',
	ground: 'grid',
	ramp: {
		dark: ['#140603', '#381208', '#782A12', '#E06236', '#FFD3C0'],
		light: ['#4A1507', '#A23E1C', '#E28360', '#F8DCCF', '#FEF5F1'],
	},
	levels: {
		dark: {
			bg: 0.24, grid: 0.3, gridOp: 0.3, hazard: 0.46, hazardOp: 0.6, line: 0.42, head: 0.6, num: 0.66, circle: 0.8,
			paper: 0.56, band: 0.36, cell: 0.42, ring: 0.7, shadow: 0.03, shadowOp: 0.6,
		},
		light: {
			bg: 0.9, grid: 0.8, gridOp: 0.5, hazard: 0.66, hazardOp: 0.6, line: 0.7, head: 0.5, num: 0.42, circle: 0.5,
			paper: 0.98, band: 0.6, cell: 0.86, ring: 0.42, shadow: 0.45, shadowOp: 0.4,
		},
	},
	card: (c) => `${hazard(c, 0, 184, 240, 22)}${month(c)}`,
	icon: (c) => `<g transform="translate(0,-2) scale(0.84)">${page(c)}</g>`,
};
