// Important: octagon (stop-sign) outline with an exclamation mark on a
// grid, hazard stripes (card only). Red.
import { g, f, hazard } from '../lib.mjs';

const OCT = (() => {
	const pts = [];
	for (let i = 0; i < 8; i++) { const a = ((i * 45 + 22.5) * Math.PI) / 180; pts.push(`${f(Math.cos(a) * 80)},${f(Math.sin(a) * 80)}`); }
	return `M${pts.join(' L')} Z`;
})();

function sign(c) {
	const art = (fill, stroke) => `
		<path d="${OCT}" fill="${fill}" stroke="${stroke}" stroke-width="13" stroke-linejoin="round"/>
		<path d="M0,-42 V16" stroke="${stroke}" stroke-width="15" stroke-linecap="round"/>
		<circle cx="0" cy="42" r="9" fill="${stroke}"/>`;
	return `
		<g opacity="${c.glowOp}" filter="url(#glow)">${art('none', g(c.mark))}</g>
		<g transform="translate(6,9)" opacity="${c.shadowOp}" filter="url(#tight)">${art('none', g(c.shadow))}</g>
		${art(g(c.fill), g(c.mark))}`;
}

export default {
	name: 'important',
	ground: 'grid',
	ramp: {
		dark: ['#160404', '#3E0E0C', '#7E1E1A', '#E04A40', '#FFD0CC'],
		light: ['#4E0E0A', '#A82A22', '#E47468', '#F8D8D4', '#FEF4F3'],
	},
	levels: {
		dark: { bg: 0.24, grid: 0.32, gridOp: 0.4, hazard: 0.46, hazardOp: 0.6, mark: 0.66, fill: 0.27, glowOp: 0.35, shadow: 0.03, shadowOp: 0.55 },
		light: { bg: 0.9, grid: 0.8, gridOp: 0.55, hazard: 0.66, hazardOp: 0.6, mark: 0.48, fill: 0.86, glowOp: 0.25, shadow: 0.45, shadowOp: 0.35 },
	},
	card: (c) => `
		${hazard(c, 0, 184, 260, 22)}
		<g transform="translate(640,116) scale(1.12)">${sign(c)}</g>`,
	icon: (c) => `<g transform="scale(0.42)">${sign(c)}</g>`,
};
