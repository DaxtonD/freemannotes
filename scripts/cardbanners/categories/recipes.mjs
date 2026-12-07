// Recipes: paddle cutting board + chef's knife on a wood table, star anise,
// peppercorns (card only). Paprika / terracotta.
import { g, barcode } from '../lib.mjs';

const BOARD = 'M-128,-60 H128 A22,22 0 0 1 150,-38 V38 A22,22 0 0 1 128,60 H-128 A22,22 0 0 1 -150,38 V30 Q-150,21 -160,21 H-196 A21,21 0 0 1 -196,-21 H-160 Q-150,-21 -150,-30 V-38 A22,22 0 0 1 -128,-60 Z';
const HOLE = 'M-208,0 a8,8 0 1 0 16,0 a8,8 0 1 0 -16,0 Z';
const BLADE = 'M2,-22 L170,-22 Q208,-20 228,-10 Q204,14 140,26 Q110,30 90,30 L8,30 Q2,30 2,24 Z';
const BEVEL = 'M8,17 L90,17.5 Q150,15.5 216,-6 Q200,14 140,26 Q110,30 90,30 L8,30 Z';
const BOLSTER = 'M-12,-22 L4,-22 Q7,-22 7,-18 L7,26 Q7,30 3,30 L-12,24 Z';
const HANDLE = 'M-11,-16 L-98,-14 Q-118,-13 -120,1 Q-118,15 -98,16 L-11,17 Z';

function board(c, tf) {
	return `
	<g transform="${tf} translate(8,14)" opacity="${c.shadowOp}"><path d="${BOARD} ${HOLE}" fill-rule="evenodd" fill="${g(c.shadow)}" filter="url(#soft)"/></g>
	<g transform="${tf} translate(0,6)"><path d="${BOARD} ${HOLE}" fill-rule="evenodd" fill="${g(c.boardEdge)}"/></g>
	<g transform="${tf}">
		<path d="${BOARD} ${HOLE}" fill-rule="evenodd" fill="${g(c.board)}"/>
		<g clip-path="url(#boardClip)">
			<rect x="-230" y="-70" width="400" height="140" filter="url(#boardGrain)" opacity="0.3"/>
			<path d="M-60,30 l50,-10 M-20,42 l44,-14 M30,-6 l36,-6 M-100,-18 l30,7 M60,20 l40,-12" stroke="${g(c.boardGrain)}" stroke-width="1" opacity="0.7"/>
			<path d="${BOARD}" fill="none" stroke="${g(c.boardEdge)}" stroke-width="3" opacity="0.5"/>
		</g>
		<path d="M-206,-2 a6,6 0 0 1 12,0" fill="none" stroke="${g(c.hole)}" stroke-width="2.5"/>
	</g>`;
}

function knife(c, tf) {
	return `
	<g transform="${tf} translate(4,8)" opacity="${c.shadowOp}" filter="url(#tight)" fill="${g(c.shadow)}"><path d="${BLADE}"/><path d="${BOLSTER}"/><path d="${HANDLE}"/></g>
	<g transform="${tf}">
		<path d="${HANDLE}" fill="${g(c.handle)}"/>
		${[-32, -62, -92].map((x) => `<circle cx="${x}" cy="1" r="3.4" fill="${g(c.rivet)}"/>`).join('')}
		<path d="${BOLSTER}" fill="${g(c.bolster)}"/>
		<path d="${BLADE}" fill="${g(c.blade)}"/>
		<path d="${BEVEL}" fill="${g(c.bevel)}" opacity="0.6"/>
		<path d="M4,-20.5 L170,-20.5 Q206,-18.5 224,-10" fill="none" stroke="${g(c.spine)}" stroke-width="2"/>
	</g>`;
}

function anise(c, x, y, s, rot) {
	const pods = [];
	for (let i = 0; i < 8; i++) pods.push(`<g transform="rotate(${i * 45 + rot})"><path d="M2,-4 C10,-8 20,-5 24,0 C20,5 10,8 2,4 Z" fill="${g(c.anise)}"/><ellipse cx="12" cy="0" rx="3.4" ry="2.2" fill="${g(c.aniseSeed)}"/></g>`);
	return `
	<g transform="translate(${x + 3},${y + 5}) scale(${s})" opacity="${c.shadowOp}" filter="url(#tight)"><circle r="22" fill="${g(c.shadow)}"/></g>
	<g transform="translate(${x},${y}) scale(${s})">${pods.join('')}<circle r="4" fill="${g(c.anise)}"/></g>`;
}

const peppers = (c, pts) => pts.map(([x, y, r]) => `<circle cx="${x + 1.5}" cy="${y + 2.5}" r="${r}" fill="${g(c.shadow)}" opacity="${c.shadowOp}"/><circle cx="${x}" cy="${y}" r="${r}" fill="${g(c.pepper)}"/>`).join('');

// The board + knife pair, in card coordinates (used by both card and icon)
const pair = (c) => `${board(c, 'translate(664,78) rotate(-32) scale(1.36,1.8)')}
		${knife(c, 'translate(590,160) rotate(-41) scale(0.85)')}`;

export default {
	name: 'recipes',
	ground: 'wood',
	ramp: {
		dark: ['#140602', '#3A160A', '#6E3218', '#B46A42', '#F0BE98'],
		light: ['#4A1E0E', '#8E4E30', '#C99274', '#EED7C6', '#FCF3EC'],
	},
	levels: {
		dark: {
			vig: 0.42, bg: 0.33, board: 0.45, boardEdge: 0.25, boardGrain: 0.36, hole: 0.2,
			blade: 0.56, bevel: 0.62, spine: 0.44, bolster: 0.52, handle: 0.17, rivet: 0.42,
			anise: 0.15, aniseSeed: 0.3, pepper: 0.13, shadow: 0.05, shadowOp: 0.6, barcode: 0.56,
		},
		light: {
			bg: 0.9, board: 0.72, boardEdge: 0.52, boardGrain: 0.64, hole: 0.88,
			blade: 0.86, bevel: 0.9, spine: 0.66, bolster: 0.76, handle: 0.36, rivet: 0.78,
			anise: 0.4, aniseSeed: 0.56, pepper: 0.36, shadow: 0.45, shadowOp: 0.4, barcode: 0.6,
		},
	},
	defs: () => `
		<filter id="boardGrain" filterUnits="userSpaceOnUse" x="-230" y="-70" width="400" height="140">
			<feTurbulence type="fractalNoise" baseFrequency="0.004 0.16" numOctaves="3" seed="11"/>
			<feColorMatrix type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  -2 0 0 0 1.12"/>
		</filter>
		<clipPath id="boardClip"><path d="${BOARD} ${HOLE}" clip-rule="evenodd"/></clipPath>`,
	card: (c) => `
		${pair(c)}
		${anise(c, 722, 186, 1.25, 10)}
		${peppers(c, [[760, 64, 4.4], [776, 76, 3.8], [748, 82, 3.4], [786, 58, 3.2]])}
		${barcode(c, 22, 196, 16)}`,
	// miniature of the same board + knife, centred on the list anchor
	icon: (c) => `<g transform="scale(0.2) translate(-640,-112)">${pair(c)}</g>`,
};
