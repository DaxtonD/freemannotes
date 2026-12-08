// Ideas: hand-drawn lightbulb with rays and a soft inner glow, a sketched
// rising arrow and doodle marks on faint grid. Lightbulb yellow.
import { g } from '../lib.mjs';

// bulb line art centred so glass centre is 0,-18; total ~ 120 tall incl. rays
function bulb(c, k = 1) {
	const sw = 3.2 * k;
	return `
		<circle cx="0" cy="-20" r="40" fill="${g(c.glow)}" opacity="${c.glowOp}" filter="url(#glow)"/>
		<g fill="none" stroke="${g(c.line)}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">
			<path d="M-17,30 C-17,14 -38,4 -38,-20 C-38,-42 -21,-58 0,-58 C21,-58 38,-42 38,-20 C38,4 17,14 17,30 Z"/>
			<path d="M-9,30 V8 C-9,-2 -16,-6 -12,-12 C-8,-17 -4,-8 0,-14 C4,-8 8,-17 12,-12 C16,-6 9,-2 9,8 V30" stroke-width="${sw * 0.7}"/>
			<path d="M-17,38 H17 M-15,46 H15 M-12,54 H12"/>
			<path d="M-6,62 H6"/>
			<g stroke-width="${sw * 0.9}">
				<path d="M0,-72 V-86"/><path d="M-36,-58 L-46,-68"/><path d="M36,-58 L46,-68"/>
				<path d="M-54,-22 H-68"/><path d="M54,-22 H68"/>
			</g>
		</g>
		<path d="M-24,-34 C-22,-44 -14,-50 -6,-51" fill="none" stroke="${g(c.hi)}" stroke-width="${sw}" stroke-linecap="round" opacity="0.7"/>`;
}

export default {
	name: 'ideas',
	ground: 'grid',
	ramp: {
		dark: ['#100E02', '#2C2607', '#5C5012', '#D4BC38', '#FFF5C0'],
		light: ['#3A3206', '#7E6E16', '#C8B248', '#F4ECC2', '#FEFBEB'],
	},
	levels: {
		dark: { bg: 0.22, grid: 0.3, gridOp: 0.4, line: 0.76, hi: 0.9, glow: 0.7, glowOp: 0.35, sketch: 0.46 },
		light: { bg: 0.9, grid: 0.8, gridOp: 0.55, line: 0.4, hi: 0.95, glow: 0.7, glowOp: 0.5, sketch: 0.6 },
	},
	card: (c) => `
		<g fill="none" stroke="${g(c.sketch)}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" opacity="0.8">
			<path d="M330,200 C400,180 470,150 560,110"/><path d="M536,104 L562,109 L548,132"/>
			<path d="M346,206 l8,-14 l8,10 l8,-16 l8,12" opacity="0.6"/>
			<path d="M70,200 l10,-12 m6,12 l10,-12 m6,12 l10,-12 m6,12 l10,-12" opacity="0.5"/>
			<path d="M450,60 c10,-8 20,8 30,0 c10,-8 20,8 30,0" opacity="0.4"/>
		</g>
		<g transform="translate(672,128) scale(1.3)">${bulb(c, 0.85)}</g>`,
	icon: (c) => `<g transform="translate(0,6) scale(0.5)">${bulb(c, 1.6)}</g>`,
};
