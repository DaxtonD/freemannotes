// Pets: a food bowl heaped with kibble, a bone, a collar with a name tag and
// a trail of paw prints (card). List icon: a paw print. Warm caramel.
import { g, f } from '../lib.mjs';

// paw print centred on 0,0, ~92 tall
function paw(c, fill, extra = '') {
	return `<g fill="${fill}" ${extra}>
		<path d="M0,6 C18,6 34,22 34,38 C34,50 22,54 12,50 C6,48 2,46 0,46 C-2,46 -6,48 -12,50 C-22,54 -34,50 -34,38 C-34,22 -18,6 0,6 Z"/>
		<ellipse cx="-30" cy="-10" rx="11" ry="14" transform="rotate(-20,-30,-10)"/>
		<ellipse cx="-11" cy="-32" rx="11" ry="15" transform="rotate(-6,-11,-32)"/>
		<ellipse cx="11" cy="-32" rx="11" ry="15" transform="rotate(6,11,-32)"/>
		<ellipse cx="30" cy="-10" rx="11" ry="14" transform="rotate(20,30,-10)"/>
	</g>`;
}
const pawIcon = (c) => `${paw(c, g(c.shadow), `transform="translate(5,8)" opacity="${c.shadowOp}" filter="url(#tight)"`)}${paw(c, g(c.paw))}
	<path d="M-20,20 C-14,14 -6,12 0,12" fill="none" stroke="${g(c.pawHi)}" stroke-width="4" stroke-linecap="round" opacity="0.6"/>`;

function bowl(c) {
	let kibble = '';
	const pts = [[-50, -6], [-30, -14], [-10, -18], [10, -16], [30, -12], [48, -4], [-40, 2], [-20, -4], [0, -8], [20, -4], [40, 0], [-6, -26], [14, -24], [-26, -22]];
	pts.forEach(([x, y], i) => { kibble += `<ellipse cx="${x}" cy="${y}" rx="9" ry="7" transform="rotate(${i * 37},${x},${y})" fill="${g(i % 3 ? c.kibble : c.kibbleLo)}"/>`; });
	return `
		<ellipse cx="6" cy="62" rx="96" ry="14" fill="${g(c.shadow)}" opacity="${c.shadowOp}" filter="url(#soft)"/>
		<path d="M-86,4 L-66,56 Q-64,62 -56,62 H56 Q64,62 66,56 L86,4 Z" fill="${g(c.bowl)}"/>
		<path d="M-80,12 L-64,52" stroke="${g(c.bowlHi)}" stroke-width="6" stroke-linecap="round" opacity="0.5"/>
		<ellipse cx="0" cy="4" rx="86" ry="16" fill="${g(c.bowlRim)}"/>
		<ellipse cx="0" cy="4" rx="74" ry="11" fill="${g(c.bowlIn)}"/>
		${kibble}`;
}

const BONE = 'M-50,-8 H50 C54,-22 74,-22 74,-8 C86,-8 86,8 74,8 C74,22 54,22 50,8 H-50 C-54,22 -74,22 -74,8 C-86,8 -86,-8 -74,-8 C-74,-22 -54,-22 -50,-8 Z';

export default {
	name: 'pets',
	ramp: {
		dark: ['#130A04', '#36200C', '#6E4420', '#D08E52', '#F8E2C8'],
		light: ['#40260E', '#8A5A2C', '#CC9C6E', '#F3E4D2', '#FDF8F2'],
	},
	levels: {
		dark: {
			bg: 0.24, trail: 0.36, shadow: 0.03, shadowOp: 0.6, paw: 0.6, pawHi: 0.8,
			bowl: 0.46, bowlHi: 0.68, bowlRim: 0.56, bowlIn: 0.2, kibble: 0.38, kibbleLo: 0.26,
			bone: 0.7, boneLo: 0.5, collar: 0.3, tag: 0.66,
		},
		light: {
			bg: 0.9, trail: 0.74, shadow: 0.45, shadowOp: 0.4, paw: 0.5, pawHi: 0.72,
			bowl: 0.56, bowlHi: 0.78, bowlRim: 0.66, bowlIn: 0.36, kibble: 0.48, kibbleLo: 0.36,
			bone: 0.96, boneLo: 0.78, collar: 0.44, tag: 0.82,
		},
	},
	card: (c) => `
		<g opacity="0.7">
			${[[60, 170, -70], [130, 128, -60], [210, 150, -74], [282, 104, -62], [356, 124, -72]].map(([x, y, r]) => `<g transform="translate(${x},${y}) rotate(${r + 90}) scale(0.32)">${paw(c, g(c.trail))}</g>`).join('')}
		</g>
		<g transform="translate(660,140) scale(1.3)">${bowl(c)}</g>
		<g transform="translate(540,196) rotate(-14) scale(0.9)">
			<path d="${BONE}" transform="translate(5,8)" fill="${g(c.shadow)}" opacity="${c.shadowOp}" filter="url(#tight)"/>
			<path d="${BONE}" fill="${g(c.bone)}"/>
			<path d="M-46,-4 H46" stroke="${g(c.boneLo)}" stroke-width="3" stroke-linecap="round" opacity="0.5"/>
		</g>
		<g transform="translate(500,58) rotate(-12)">
			<ellipse cx="0" cy="0" rx="58" ry="22" fill="none" stroke="${g(c.collar)}" stroke-width="12"/>
			<ellipse cx="0" cy="0" rx="58" ry="22" fill="none" stroke="${g(c.tag)}" stroke-width="2" stroke-dasharray="3 7" opacity="0.6"/>
			<circle cx="0" cy="34" r="13" fill="${g(c.tag)}"/><circle cx="0" cy="34" r="8" fill="none" stroke="${g(c.collar)}" stroke-width="1.6" opacity="0.6"/>
			<path d="M0,21 V24" stroke="${g(c.tag)}" stroke-width="3"/>
		</g>`,
	icon: (c) => `<g transform="translate(0,-1) scale(0.7)">${pawIcon(c)}</g>`,
};
