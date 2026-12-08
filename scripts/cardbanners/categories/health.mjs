// Health: monitor HUD frame, glowing ECG trace running into a heart with a
// medical cross. Medical teal.
import { g } from '../lib.mjs';

const HEART = 'M0,40 C-10,32 -50,10 -50,-16 C-50,-36 -34,-48 -18,-46 C-8,-45 -3,-39 0,-33 C3,-39 8,-45 18,-46 C34,-48 50,-36 50,-16 C50,10 10,32 0,40 Z';

function heart(c) {
	return `
		<path d="${HEART}" transform="translate(6,9)" fill="${g(c.shadow)}" opacity="${c.shadowOp}" filter="url(#tight)"/>
		<path d="${HEART}" fill="${g(c.heart)}"/>
		<path d="${HEART}" filter="url(#paperTex)" opacity="0.1"/>
		<path d="M-36,-30 C-30,-38 -20,-40 -12,-36" fill="none" stroke="${g(c.heartHi)}" stroke-width="5" stroke-linecap="round" opacity="0.6"/>
		<path d="M-7,-22 h14 v14 h14 v14 h-14 v14 h-14 v-14 h-14 v-14 h14 Z" fill="${g(c.cross)}"/>`;
}

const ECG = 'M300,138 H430 L440,128 L448,138 H470 L478,146 L490,70 L502,176 L512,124 L520,138 H560 L572,120 L584,138 H604 L612,146 L622,92 L632,160 L640,138 H690';

export default {
	name: 'health',
	ramp: {
		dark: ['#031012', '#0B2A2E', '#1A5258', '#4FA3AA', '#CAF0F2'],
		light: ['#0E3236', '#33717A', '#7DB8BE', '#DAF0F1', '#F4FBFB'],
	},
	levels: {
		dark: { bg: 0.24, frame: 0.42, trace: 0.78, glowOp: 0.5, heart: 0.5, heartHi: 0.66, cross: 0.2, shadow: 0.03, shadowOp: 0.6 },
		light: { bg: 0.9, frame: 0.66, trace: 0.36, glowOp: 0.25, heart: 0.58, heartHi: 0.74, cross: 0.95, shadow: 0.45, shadowOp: 0.4 },
	},
	card: (c) => `
		<g fill="none" stroke="${g(c.frame)}" stroke-width="1.8" opacity="0.75">
			<path d="M14,40 V30 Q14,22 22,22 H360 l10,8 H778 Q786,30 786,38 V196 Q786,206 776,206 H440 l-10,-8 H22 Q14,198 14,190 V60"/>
			<path d="M30,186 H130 M30,194 H90" opacity="0.6"/>
			<path d="M700,40 H770 M740,48 H770" opacity="0.6"/>
		</g>
		<path d="${ECG}" fill="none" stroke="${g(c.trace)}" stroke-width="7" stroke-linejoin="round" opacity="${c.glowOp}" filter="url(#glow)"/>
		<path d="${ECG}" fill="none" stroke="${g(c.trace)}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>
		<g transform="translate(726,114) scale(1.05)">${heart(c)}</g>`,
	icon: (c) => `<g transform="translate(0,-3) scale(0.78)">${heart(c)}</g>`,
};
