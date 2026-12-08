// Fitness: a dumbbell and a stopwatch on a ribbed gym mat, hazard stripes
// (card). List icon: the dumbbell. Energetic lime.
import { g, f, hazard } from '../lib.mjs';

// dumbbell centred on 0,0, ~250 wide
function dumbbell(c) {
	const plates = (s) => `
		<rect x="${s * 62 - (s < 0 ? 18 : 0)}" y="-40" width="18" height="80" rx="5" fill="${g(c.plate)}"/>
		<rect x="${s * 82 - (s < 0 ? 16 : 0)}" y="-32" width="16" height="64" rx="5" fill="${g(c.plate2)}"/>
		<rect x="${s * 100 - (s < 0 ? 14 : 0)}" y="-10" width="14" height="20" rx="3" fill="${g(c.bar)}"/>
		<rect x="${s * 62 - (s < 0 ? 18 : 0) + (s < 0 ? 4 : 2)}" y="-36" width="5" height="72" rx="2" fill="${g(c.plateHi)}" opacity="0.5"/>`;
	let knurl = '';
	for (let x = -54; x <= 54; x += 6) knurl += `M${x},-5 l3,10 `;
	return `
		<g transform="translate(8,12)" opacity="${c.shadowOp}" filter="url(#tight)" fill="${g(c.shadow)}"><rect x="-114" y="-40" width="228" height="80" rx="8"/></g>
		<rect x="-62" y="-7" width="124" height="14" rx="4" fill="${g(c.bar)}"/>
		<path d="${knurl}" stroke="${g(c.knurl)}" stroke-width="1.4" opacity="0.7"/>
		<rect x="-62" y="-7" width="124" height="4" rx="2" fill="${g(c.barHi)}" opacity="0.6"/>
		${plates(-1)}${plates(1)}`;
}

function stopwatch(c, R = 46) {
	let ticks = '';
	for (let i = 0; i < 12; i++) { const a = i * 30 * Math.PI / 180; ticks += `M${f(Math.sin(a) * R * 0.66)},${f(-Math.cos(a) * R * 0.66)} L${f(Math.sin(a) * R * 0.78)},${f(-Math.cos(a) * R * 0.78)} `; }
	return `
		<circle r="${R + 2}" transform="translate(6,9)" fill="${g(c.shadow)}" opacity="${c.shadowOp}" filter="url(#tight)"/>
		<rect x="-8" y="${-R - 16}" width="16" height="14" rx="3" fill="${g(c.bar)}"/>
		<rect x="-14" y="${-R - 22}" width="28" height="8" rx="4" fill="${g(c.plate)}"/>
		<rect x="${R * 0.62}" y="${-R * 0.86}" width="12" height="10" rx="2" transform="rotate(40,${R * 0.62},${-R * 0.86})" fill="${g(c.bar)}"/>
		<circle r="${R}" fill="${g(c.plate)}"/>
		<circle r="${R * 0.86}" fill="${g(c.face)}"/>
		<path d="${ticks}" stroke="${g(c.tick)}" stroke-width="2.4" stroke-linecap="round"/>
		<path d="M0,0 L${f(R * 0.5)},${f(-R * 0.36)}" stroke="${g(c.hand)}" stroke-width="3.2" stroke-linecap="round"/>
		<path d="M0,0 V${f(-R * 0.62)}" stroke="${g(c.tick)}" stroke-width="2" stroke-linecap="round" opacity="0.6"/>
		<circle r="4" fill="${g(c.hand)}"/>`;
}

function mat(c) {
	let ribs = '';
	for (let y = 112; y < 230; y += 10) ribs += `M330,${y} H800 `;
	return `<rect x="330" y="104" width="470" height="126" fill="${g(c.mat)}"/>
		<path d="${ribs}" stroke="${g(c.matLo)}" stroke-width="2" opacity="0.6"/>
		<path d="M330,104 H800" stroke="${g(c.matHi)}" stroke-width="3" opacity="0.6"/>`;
}

export default {
	name: 'fitness',
	ramp: {
		dark: ['#0B1002', '#212E06', '#48620E', '#A8D22C', '#EEF8C4'],
		light: ['#2B3A06', '#5E7A14', '#A4C450', '#EAF3CC', '#FAFCEE'],
	},
	levels: {
		dark: {
			bg: 0.23, hazard: 0.5, hazardOp: 0.6, shadow: 0.03, shadowOp: 0.6, mat: 0.2, matLo: 0.14, matHi: 0.3,
			bar: 0.58, barHi: 0.8, knurl: 0.34, plate: 0.3, plate2: 0.38, plateHi: 0.6, face: 0.66, tick: 0.24, hand: 0.12,
		},
		light: {
			bg: 0.9, hazard: 0.66, hazardOp: 0.6, shadow: 0.45, shadowOp: 0.4, mat: 0.8, matLo: 0.72, matHi: 0.9,
			bar: 0.66, barHi: 0.9, knurl: 0.46, plate: 0.38, plate2: 0.48, plateHi: 0.7, face: 0.97, tick: 0.4, hand: 0.24,
		},
	},
	card: (c) => `
		${mat(c)}
		${hazard(c, 0, 184, 240, 22)}
		<g transform="translate(560,150) rotate(-14)">${dumbbell(c)}</g>
		<g transform="translate(722,70)">${stopwatch(c)}</g>`,
	icon: (c) => `<g transform="rotate(-18) scale(0.42)">${dumbbell(c)}</g>`,
};
