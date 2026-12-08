// Reminder: rounded warning triangle with an exclamation mark over CRT
// scanlines. Amber.
import { g, barcode } from '../lib.mjs';

const TRI = 'M0,-74 Q8,-74 12,-67 L84,60 Q88,68 80,72 H-80 Q-88,68 -84,60 L-12,-67 Q-8,-74 0,-74 Z';
function warning(c) {
	const art = (fill, stroke) => `
		<path d="${TRI}" fill="${fill}" stroke="${stroke}" stroke-width="13" stroke-linejoin="round"/>
		<path d="M0,-30 V22" stroke="${stroke}" stroke-width="14" stroke-linecap="round"/>
		<circle cx="0" cy="46" r="8.5" fill="${stroke}"/>`;
	return `
		<g opacity="${c.glowOp}" filter="url(#glow)">${art('none', g(c.mark))}</g>
		<g transform="translate(6,9)" opacity="${c.shadowOp}" filter="url(#tight)">${art('none', g(c.shadow))}</g>
		${art(g(c.fill), g(c.mark))}`;
}

const scanlines = (c, W, H) => {
	let d = '';
	for (let y = 2; y < H; y += 6) d += `M0,${y} H${W} `;
	return `<path d="${d}" stroke="${g(c.scan)}" stroke-width="1.2" opacity="0.35"/>`;
};

export default {
	name: 'reminder',
	ramp: {
		dark: ['#120A02', '#352109', '#704612', '#E09E2E', '#FFE6AE'],
		light: ['#4A2F05', '#A06812', '#E2AC50', '#F8E7C4', '#FEF9EE'],
	},
	levels: {
		dark: { bg: 0.24, scan: 0.32, mark: 0.66, fill: 0.27, glowOp: 0.35, shadow: 0.03, shadowOp: 0.55, barcode: 0.5 },
		light: { bg: 0.9, scan: 0.82, mark: 0.48, fill: 0.86, glowOp: 0.25, shadow: 0.45, shadowOp: 0.35, barcode: 0.62 },
	},
	card: (c) => `
		${scanlines(c, 800, 230)}
		${barcode(c, 22, 196, 16, 11)}
		<g transform="translate(640,116) scale(1.12)">${warning(c)}</g>`,
	icon: (c) => `<g transform="scale(0.44)">${warning(c)}</g>`,
};
