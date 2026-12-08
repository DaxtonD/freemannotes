// Music: a vinyl record sliding out of its sleeve, headphones resting on
// top, equaliser bars (card). List icon: headphones. Violet.
import { g, f } from '../lib.mjs';

function record(c, R = 100) {
	let grooves = '';
	for (let r = 36; r < R - 4; r += 5) grooves += `<circle r="${r}"/>`;
	return `
		<circle r="${R}" transform="translate(8,10)" fill="${g(c.shadow)}" opacity="${c.shadowOp}" filter="url(#soft)"/>
		<circle r="${R}" fill="${g(c.vinyl)}"/>
		<g fill="none" stroke="${g(c.groove)}" stroke-width="1" opacity="0.5">${grooves}</g>
		<path d="M0,0 L${f(R * 0.94)},${f(-R * 0.34)} A${R},${R} 0 0 0 ${f(R * 0.6)},${f(-R * 0.8)} Z" fill="${g(c.shine)}" opacity="0.18"/>
		<path d="M0,0 L${f(-R * 0.94)},${f(R * 0.34)} A${R},${R} 0 0 0 ${f(-R * 0.6)},${f(R * 0.8)} Z" fill="${g(c.shine)}" opacity="0.12"/>
		<circle r="32" fill="${g(c.label)}"/>
		<circle r="24" fill="none" stroke="${g(c.labelInk)}" stroke-width="1.5" opacity="0.6"/>
		<path d="M-14,-8 H14 M-10,8 H10" stroke="${g(c.labelInk)}" stroke-width="3" stroke-linecap="round" opacity="0.6"/>
		<circle r="4" fill="${g(c.vinyl)}"/>`;
}

// headphones centred on 0,0 (~120 wide, ~112 tall)
function headphones(c) {
	const art = (band, cup, pad) => `
		<path d="M-46,14 V-6 A46,46 0 0 1 46,-6 V14" fill="none" stroke="${band}" stroke-width="10" stroke-linecap="round"/>
		<rect x="-62" y="4" width="28" height="50" rx="12" fill="${cup}"/>
		<rect x="34" y="4" width="28" height="50" rx="12" fill="${cup}"/>
		<rect x="-40" y="10" width="10" height="38" rx="5" fill="${pad}"/>
		<rect x="30" y="10" width="10" height="38" rx="5" fill="${pad}"/>`;
	return `
		<g transform="translate(6,9)" opacity="${c.shadowOp}" filter="url(#tight)">${art(g(c.shadow), g(c.shadow), g(c.shadow))}</g>
		${art(g(c.band), g(c.cup), g(c.pad))}
		<path d="M-38,-30 A46,46 0 0 1 -12,-50" fill="none" stroke="${g(c.bandHi)}" stroke-width="3" stroke-linecap="round" opacity="0.7"/>
		<rect x="-58" y="8" width="6" height="40" rx="3" fill="${g(c.bandHi)}" opacity="0.45"/>
		<rect x="38" y="8" width="6" height="40" rx="3" fill="${g(c.bandHi)}" opacity="0.45"/>`;
}

function eq(c) {
	const hs = [26, 48, 70, 40, 88, 60, 34, 76, 52, 30, 64, 44, 22];
	return `<g fill="${g(c.eq)}" opacity="0.6">${hs.map((h, i) => `<rect x="${30 + i * 16}" y="${200 - h}" width="9" height="${h}" rx="2"/>`).join('')}</g>
		<path d="M24,204 H240" stroke="${g(c.eq)}" stroke-width="1.5" opacity="0.5"/>`;
}

export default {
	name: 'music',
	ramp: {
		dark: ['#0A0618', '#1D1340', '#3C2A80', '#8A68E8', '#E5DBFD'],
		light: ['#231452', '#52399E', '#9A84DC', '#E6E0F8', '#F8F6FE'],
	},
	levels: {
		dark: {
			bg: 0.23, eq: 0.42, shadow: 0.03, shadowOp: 0.6,
			sleeve: 0.34, sleeveHi: 0.48, vinyl: 0.1, groove: 0.3, shine: 0.9, label: 0.62, labelInk: 0.3,
			band: 0.5, bandHi: 0.78, cup: 0.38, pad: 0.22,
		},
		light: {
			bg: 0.9, eq: 0.66, shadow: 0.45, shadowOp: 0.4,
			sleeve: 0.74, sleeveHi: 0.86, vinyl: 0.4, groove: 0.62, shine: 1, label: 0.92, labelInk: 0.56,
			band: 0.5, bandHi: 0.8, cup: 0.42, pad: 0.3,
		},
	},
	card: (c) => `
		${eq(c)}
		<g transform="translate(440,10) rotate(-6)">
			<rect x="0" y="0" width="210" height="210" transform="translate(10,12)" fill="${g(c.shadow)}" opacity="${c.shadowOp}" filter="url(#soft)"/>
			<rect x="0" y="0" width="210" height="210" rx="3" fill="${g(c.sleeve)}"/>
			<circle cx="105" cy="105" r="62" fill="none" stroke="${g(c.sleeveHi)}" stroke-width="10" opacity="0.6"/>
			<circle cx="105" cy="105" r="30" fill="${g(c.sleeveHi)}" opacity="0.5"/>
		</g>
		<g transform="translate(616,120)">${record(c)}</g>
		<g transform="translate(748,134) rotate(16) scale(1.05)">${headphones(c)}</g>`,
	icon: (c) => `<g transform="translate(0,2) scale(0.6)">${headphones(c)}</g>`,
};
