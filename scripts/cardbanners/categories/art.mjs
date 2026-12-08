// Art: a painter's palette with paint dabs and a thumb hole, two brushes and
// a squeezed paint tube, loose brush strokes (card). List icon: palette with
// a brush. Fuchsia.
import { g } from '../lib.mjs';

const PALETTE = 'M0,-70 C58,-72 104,-40 104,2 C104,40 74,66 34,66 C10,66 8,50 -6,46 C-20,42 -30,58 -52,58 C-86,58 -104,30 -104,0 C-104,-42 -58,-68 0,-70 Z';
const HOLE = 'M-60,14 a14,12 0 1 0 28,0 a14,12 0 1 0 -28,0 Z';

function palette(c) {
	const dabs = [[-58, -26, 'dabA'], [-22, -44, 'dabB'], [20, -46, 'dabC'], [58, -30, 'dabA'], [74, 8, 'dabB'], [44, 34, 'dabC']];
	return `
		<path d="${PALETTE} ${HOLE}" fill-rule="evenodd" transform="translate(10,12)" fill="${g(c.shadow)}" opacity="${c.shadowOp}" filter="url(#soft)"/>
		<path d="${PALETTE} ${HOLE}" fill-rule="evenodd" fill="${g(c.wood)}"/>
		<path d="${PALETTE}" fill="none" stroke="${g(c.woodHi)}" stroke-width="3" opacity="0.5" transform="translate(-2,-2) scale(0.97)"/>
		${dabs.map(([x, y, t], i) => `<path d="M${x - 12},${y} C${x - 14},${y - 12} ${x + 4},${y - 16} ${x + 12},${y - 6} C${x + 18},${y + 4} ${x + 6},${y + 14} ${x - 4},${y + 11} C${x - 12},${y + 9} ${x - 10},${y + 4} ${x - 12},${y} Z" fill="${g(c[t])}"/><circle cx="${x - 3}" cy="${y - 5}" r="3" fill="${g(c.gloss)}" opacity="0.7"/>`).join('')}`;
}

// brush, bristle tip at 0,0, handle along +x (~230 long)
function brush(c, s = 1) {
	return `<g transform="scale(${s})">
		<g transform="translate(6,8)" opacity="${c.shadowOp}" filter="url(#tight)" fill="${g(c.shadow)}"><path d="M0,0 C8,-10 30,-10 40,-7 H230 V7 H40 C30,10 8,10 0,0 Z"/></g>
		<path d="M0,0 C8,-10 26,-10 36,-7 V7 C26,10 8,10 0,0 Z" fill="${g(c.dabB)}"/>
		<rect x="36" y="-8" width="30" height="16" rx="2" fill="${g(c.ferrule)}"/>
		<rect x="36" y="-8" width="30" height="5" fill="${g(c.gloss)}" opacity="0.5"/>
		<path d="M66,-7 C120,-6 180,-4 230,-3 Q236,0 230,3 C180,4 120,6 66,7 Z" fill="${g(c.handle)}"/>
	</g>`;
}

function tube(c) {
	return `
		<g transform="translate(6,8)" opacity="${c.shadowOp}" filter="url(#tight)" fill="${g(c.shadow)}"><path d="M0,-22 H96 L112,-10 V10 L96,22 H0 Z"/></g>
		<path d="M0,-22 H96 L112,-10 V10 L96,22 H0 Z" fill="${g(c.tube)}"/>
		<path d="M0,-22 H96 L104,-16 H0 Z" fill="${g(c.gloss)}" opacity="0.4"/>
		<rect x="20" y="-12" width="56" height="24" rx="3" fill="${g(c.dabA)}"/>
		<rect x="-14" y="-12" width="14" height="24" fill="${g(c.ferrule)}"/>
		<path d="M112,-6 h14 v12 h-14 Z" fill="${g(c.ferrule)}"/>
		<path d="M126,0 C140,-4 150,8 164,4" fill="none" stroke="${g(c.dabA)}" stroke-width="8" stroke-linecap="round"/>`;
}

export default {
	name: 'art',
	ramp: {
		dark: ['#14051A', '#3A0E40', '#7A2282', '#D85ADB', '#FAD6FA'],
		light: ['#460E4C', '#962A9C', '#D884D8', '#F6DDF6', '#FEF5FE'],
	},
	levels: {
		dark: {
			bg: 0.24, stroke: 0.4, shadow: 0.03, shadowOp: 0.6,
			wood: 0.5, woodHi: 0.7, dabA: 0.74, dabB: 0.3, dabC: 0.9, gloss: 1,
			ferrule: 0.62, handle: 0.2, tube: 0.66,
		},
		light: {
			bg: 0.9, stroke: 0.74, shadow: 0.45, shadowOp: 0.4,
			wood: 0.64, woodHi: 0.82, dabA: 0.42, dabB: 0.26, dabC: 0.88, gloss: 1,
			ferrule: 0.8, handle: 0.36, tube: 0.94,
		},
	},
	card: (c) => `
		<g fill="none" stroke="${g(c.stroke)}" stroke-linecap="round" opacity="0.55">
			<path d="M40,170 C90,120 150,190 210,140 S320,120 360,160" stroke-width="14"/>
			<path d="M60,90 C120,70 170,110 240,80" stroke-width="7"/>
		</g>
		<g transform="translate(640,122) rotate(-8)">${palette(c)}</g>
		<g transform="translate(452,200) rotate(-6) scale(1.2)">${tube(c)}</g>
		<g transform="translate(612,50) rotate(28)">${brush(c)}</g>
		<g transform="translate(560,92) rotate(14) scale(0.8)">${brush(c)}</g>`,
	icon: (c) => `<g transform="translate(-2,2) scale(0.44)">${palette(c)}<g transform="translate(-30,-40) rotate(32)">${brush(c, 0.62)}</g></g>`,
};
