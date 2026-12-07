// Maintenance: big open-end wrench running off the bottom, a gear at the
// edge, grid + hazard stripes (card only). Steel greys with safety-yellow
// highlights (split ramp: darks/mids grey, highlights yellow).
import { g, f, hazard } from '../lib.mjs';

// Wrench in local coords: open jaw head at (128,0), box end at (-170,0).
const SLOT = 'M128,-12 L210,-12 L210,12 L128,12 Z';
function wrenchShape(fill) {
	return `<g mask="url(#jaw)">
		<rect x="-170" y="-13" width="300" height="26" rx="13" fill="${fill}"/>
		<circle cx="128" cy="0" r="34" fill="${fill}"/>
		<path d="M-170,-26 a26,26 0 1 0 0.01,0 Z M-170,-12 l10.4,6 v12 l-10.4,6 l-10.4,-6 v-12 Z" fill-rule="evenodd" fill="${fill}"/>
	</g>`;
}
function wrench(c) {
	return `
		<g transform="translate(7,10)" opacity="${c.shadowOp}" filter="url(#tight)">${wrenchShape(g(c.shadow))}</g>
		${wrenchShape(g(c.steel))}
		<g mask="url(#jaw)" fill="none" stroke-linecap="round">
			<path d="M-140,-5 H96" stroke="${g(c.steelHi)}" stroke-width="3" opacity="0.7"/>
			<path d="M-138,7 H98" stroke="${g(c.steelLo)}" stroke-width="3" opacity="0.6"/>
			<path d="M104,-22 A34,34 0 0 1 150,-26" stroke="${g(c.steelHi)}" stroke-width="3" opacity="0.6"/>
		</g>
		<path d="M-80,-4 h80 v8 h-80 Z" fill="${g(c.steelLo)}" opacity="0.5"/>`;
}
const jawMask = `<mask id="jaw" maskUnits="userSpaceOnUse" x="-220" y="-60" width="460" height="120">
		<rect x="-220" y="-60" width="460" height="120" fill="#fff"/>
		<g transform="rotate(14,128,0)"><path d="${SLOT}" fill="#000"/><circle cx="128" cy="0" r="12" fill="#000"/></g>
	</mask>`;

function gear(c, teeth = 10, R = 46, r = 36, hole = 15) {
	let d = '';
	for (let i = 0; i < teeth; i++) {
		const a0 = (i / teeth) * Math.PI * 2, a1 = a0 + Math.PI / teeth * 0.5, a2 = a0 + Math.PI / teeth, a3 = a0 + Math.PI / teeth * 1.5;
		const p = (rad, a) => `${f(Math.cos(a) * rad)},${f(Math.sin(a) * rad)}`;
		d += `${i ? 'L' : 'M'}${p(r, a0)} L${p(R, a0 + 0.08)} L${p(R, a1 + 0.1)} L${p(r, a2)} L${p(r, a3)} `;
	}
	return `<path d="${d}Z M${hole},0 a${hole},${hole} 0 1 0 0.01,0 Z" fill-rule="evenodd" fill="${g(c.gear)}"/>`;
}

export default {
	name: 'maintenance',
	ground: 'grid',
	ramp: {
		dark: ['#0D0D0B', '#262620', '#4C4B44', '#C7A73A', '#FFE47A'],
		light: ['#33312A', '#6E6C62', '#ACAA9E', '#F1E7B6', '#FDFAEB'],
	},
	levels: {
		dark: {
			bg: 0.24, grid: 0.34, gridOp: 0.45, hazard: 0.8, hazardOp: 0.5, shadow: 0.03, shadowOp: 0.6,
			steel: 0.46, steelHi: 0.6, steelLo: 0.32, gear: 0.38,
		},
		light: {
			bg: 0.9, grid: 0.8, gridOp: 0.55, hazard: 0.82, hazardOp: 0.7, shadow: 0.45, shadowOp: 0.4,
			steel: 0.52, steelHi: 0.68, steelLo: 0.4, gear: 0.6,
		},
	},
	defs: () => jawMask,
	card: (c) => `
		${hazard(c, 0, 184, 220, 22)}
		<g transform="translate(756,168) rotate(12) scale(1.25)" opacity="0.9">${gear(c)}</g>
		<g transform="translate(556,196) rotate(-55) scale(1.45)">${wrench(c)}</g>`,
	icon: (c) => `<g transform="translate(2,4) rotate(-30) scale(0.34)">${wrench(c)}</g>`,
};
