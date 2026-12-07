// Grocery: kraft paper bag with a printed cart, bottles and produce poking
// out; handwritten list scribbles + hazard stripes (card only). Leafy green.
import { g, f, hazard } from '../lib.mjs';

// Bag + contents in card coordinates; bag bottom at y=240 (just off-card).
function bag(c) {
	return `<g transform="translate(580,240) scale(1.15) translate(-580,-240)">${bagInner(c)}</g>`;
}

function bagInner(c) {
	const body = 'M470,108 L690,108 L700,240 L460,240 Z';
	const leaf = (x, y, rot, s = 1) => `<g transform="translate(${x},${y}) rotate(${rot}) scale(${s})"><path d="M0,0 C8,-14 22,-22 40,-24 C34,-10 20,0 0,0 Z" fill="${g(c.leaf)}"/><path d="M0,0 C12,-8 24,-14 38,-22" fill="none" stroke="${g(c.leafVein)}" stroke-width="1.6"/></g>`;
	return `
	<!-- shadow -->
	<path d="${body}" transform="translate(14,10)" fill="${g(c.shadow)}" opacity="${c.shadowOp}" filter="url(#soft)"/>
	<!-- tall bottle (back left) -->
	<g transform="translate(0,22)">
		<path d="M498,112 L498,62 Q498,48 508,40 L508,18 L526,18 L526,40 Q536,48 536,62 L536,112 Z" fill="${g(c.bottle)}"/>
		<rect x="506" y="10" width="22" height="10" rx="2" fill="${g(c.cap)}"/>
		<path d="M506,58 L506,104" stroke="${g(c.bottleHi)}" stroke-width="4" stroke-linecap="round" opacity="0.6"/>
	</g>
	<!-- wine bottle (back right) -->
	<g transform="translate(0,22) rotate(8,650,110)">
		<path d="M632,112 L632,56 Q632,40 642,32 L642,6 L658,6 L658,32 Q668,40 668,56 L668,112 Z" fill="${g(c.bottleDark)}"/>
		<path d="M640,52 L640,104" stroke="${g(c.bottleHi)}" stroke-width="3.5" stroke-linecap="round" opacity="0.45"/>
	</g>
	<!-- greens -->
	${leaf(572, 96, -70, 1.3)}${leaf(590, 92, -40, 1.1)}${leaf(556, 98, -105, 1.15)}
	<!-- round produce -->
	<circle cx="560" cy="96" r="26" fill="${g(c.produce)}"/>
	<path d="M545,82 a18,18 0 0 1 20,-6" fill="none" stroke="${g(c.produceHi)}" stroke-width="4" stroke-linecap="round" opacity="0.7"/>
	<path d="M560,70 q2,-8 8,-10" fill="none" stroke="${g(c.leafVein)}" stroke-width="2.4" stroke-linecap="round"/>
	<circle cx="612" cy="92" r="24" fill="${g(c.produce2)}"/>
	<path d="M598,80 a16,16 0 0 1 18,-6" fill="none" stroke="${g(c.produceHi)}" stroke-width="3.5" stroke-linecap="round" opacity="0.6"/>
	<!-- bag -->
	<path d="${body}" fill="${g(c.bag)}"/>
	<path d="${body}" filter="url(#paperTex)" opacity="0.12"/>
	<path d="M470,108 L690,108 L691,124 L469,124 Z" fill="${g(c.bagFold)}"/>
	<path d="M470,124 L690,124" stroke="${g(c.bagShade)}" stroke-width="2"/>
	<path d="M470,108 l6,-5 l6,5 l6,-5 l6,5 l6,-5 l6,5 l6,-5 l6,5 l6,-5 l6,5 l6,-5 l6,5 l6,-5 l6,5 l6,-5 l6,5 l6,-5 l6,5 l6,-5 l6,5 l6,-5 l6,5 l6,-5 l6,5 l6,-5 l6,5 l6,-5 l6,5 l6,-5 l6,5 l6,-5 l6,5 l6,-5 l6,5 l6,-5 l4,3" fill="none" stroke="${g(c.bagFold)}" stroke-width="2"/>
	<path d="M520,128 L516,236 M640,128 L646,236" stroke="${g(c.bagShade)}" stroke-width="2" opacity="0.6"/>
	<!-- printed cart -->
	<g fill="none" stroke="${g(c.ink)}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
		<path d="M536,150 H552 L566,196 H624 L636,162 H558"/>
		<path d="M562,178 H630"/>
		<path d="M578,162 L582,196 M598,162 L598,196 M616,162 L612,196"/>
		<circle cx="574" cy="210" r="6"/><circle cx="616" cy="210" r="6"/>
	</g>`;
}

function scribbles(c) {
	const line = (y, w) => `<path d="M28,${y} q8,-4 16,0 t16,0 t16,0 t16,0 ${'t16,0 '.repeat(Math.max(0, Math.round(w / 16) - 4))}"/>`;
	return `<g fill="none" stroke="${g(c.scribble)}" stroke-width="1.6" stroke-linecap="round" opacity="0.6">
		${line(112, 150)}${line(128, 110)}${line(144, 170)}${line(160, 90)}
	</g>`;
}

export default {
	name: 'grocery',
	ramp: {
		dark: ['#060E05', '#15270C', '#30521C', '#71A046', '#D9EEC2'],
		light: ['#1E3410', '#4E7330', '#90B46E', '#E1EED2', '#F8FBF2'],
	},
	levels: {
		dark: {
			bg: 0.24, hazard: 0.4, scribble: 0.42, shadow: 0.04, shadowOp: 0.6,
			bag: 0.54, bagFold: 0.6, bagShade: 0.4, ink: 0.26,
			bottle: 0.3, bottleDark: 0.18, bottleHi: 0.55, cap: 0.5,
			produce: 0.56, produce2: 0.44, produceHi: 0.72, leaf: 0.5, leafVein: 0.32,
		},
		light: {
			bg: 0.9, hazard: 0.68, hazardOp: 0.6, scribble: 0.62, shadow: 0.45, shadowOp: 0.4,
			bag: 0.78, bagFold: 0.84, bagShade: 0.64, ink: 0.44,
			bottle: 0.52, bottleDark: 0.4, bottleHi: 0.8, cap: 0.66,
			produce: 0.66, produce2: 0.56, produceHi: 0.86, leaf: 0.6, leafVein: 0.44,
		},
	},
	card: (c) => `${scribbles(c)}${hazard(c, 0, 184, 240, 22)}${bag(c)}`,
	icon: (c) => `<g transform="scale(0.3) translate(-580,-118)">${bag(c)}</g>`,
};
