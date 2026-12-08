// Garden: a terracotta pot with a leafy plant, a hand trowel and a seed
// packet, soil crumbs (card). List icon: the potted plant. Terracotta clay.
import { g, f } from '../lib.mjs';

const LEAF = 'M0,0 C10,-14 30,-22 52,-20 C44,-4 22,6 0,0 Z';
const leaf = (c, x, y, rot, s = 1, tone = 'leaf') => `<g transform="translate(${x},${y}) rotate(${rot}) scale(${s})"><path d="${LEAF}" fill="${g(c[tone])}"/><path d="M2,-1 C16,-8 30,-13 46,-18" fill="none" stroke="${g(c.vein)}" stroke-width="2" opacity="0.7"/></g>`;

// pot + plant, origin at the pot's bottom-centre (~190 tall)
function plant(c) {
	const stems = `<g fill="none" stroke="${g(c.stem)}" stroke-width="4" stroke-linecap="round">
		<path d="M0,-96 C-4,-120 -20,-140 -34,-158"/><path d="M0,-96 C6,-124 22,-142 40,-150"/><path d="M0,-96 C0,-130 4,-156 2,-178"/></g>`;
	return `
		<g transform="translate(10,12)" opacity="${c.shadowOp}" filter="url(#soft)"><path d="M-58,-96 H58 L46,0 H-46 Z" fill="${g(c.shadow)}"/><circle cx="0" cy="-140" r="60" fill="${g(c.shadow)}"/></g>
		${stems}
		${leaf(c, -2, -112, 200, 1.1, 'leafLo')}${leaf(c, 2, -112, -20, 1.1)}
		${leaf(c, -18, -138, 220, 0.95)}${leaf(c, 20, -136, -40, 0.95, 'leafLo')}
		${leaf(c, -32, -156, 250, 0.85, 'leafLo')}${leaf(c, 38, -150, -60, 0.85)}
		${leaf(c, 2, -176, -100, 0.8)}${leaf(c, 0, -172, -80, 0.8, 'leafLo')}
		<path d="M-50,-78 L-44,0 H44 L50,-78 Z" fill="${g(c.pot)}"/>
		<path d="M-50,-78 L-44,0 H-30 L-36,-78 Z" fill="${g(c.potHi)}" opacity="0.45"/>
		<path d="M36,-78 L30,0 H44 L50,-78 Z" fill="${g(c.potLo)}" opacity="0.6"/>
		<rect x="-60" y="-100" width="120" height="24" rx="4" fill="${g(c.rim)}"/>
		<rect x="-60" y="-100" width="120" height="6" rx="3" fill="${g(c.potHi)}" opacity="0.6"/>
		<ellipse cx="0" cy="-100" rx="54" ry="6" fill="${g(c.soil)}"/>`;
}

function trowel(c) {
	return `
		<g transform="translate(6,9)" opacity="${c.shadowOp}" filter="url(#tight)" fill="${g(c.shadow)}"><path d="M0,-22 C40,-26 80,-14 96,0 C80,14 40,26 0,22 Z"/><rect x="-104" y="-8" width="100" height="16" rx="8"/></g>
		<rect x="-104" y="-9" width="84" height="18" rx="9" fill="${g(c.handle)}"/>
		<rect x="-100" y="-6" width="74" height="5" rx="2.5" fill="${g(c.potHi)}" opacity="0.4"/>
		<rect x="-22" y="-4" width="26" height="8" fill="${g(c.metalLo)}"/>
		<path d="M0,-22 C40,-26 80,-14 96,0 C80,14 40,26 0,22 Z" fill="${g(c.metal)}"/>
		<path d="M8,0 C40,-2 70,-1 90,0" stroke="${g(c.metalLo)}" stroke-width="2.5" opacity="0.6"/>`;
}

function packet(c) {
	return `
		<g transform="translate(8,10)" opacity="${c.shadowOp}" filter="url(#tight)"><rect width="80" height="110" fill="${g(c.shadow)}"/></g>
		<rect width="80" height="110" rx="3" fill="${g(c.packet)}"/>
		<path d="M0,10 H80" stroke="${g(c.potLo)}" stroke-width="2" stroke-dasharray="3 3" opacity="0.6"/>
		<circle cx="40" cy="50" r="20" fill="${g(c.leaf)}" opacity="0.8"/>
		${leaf(c, 30, 54, -60, 0.5, 'leafLo')}${leaf(c, 48, 52, -120, 0.5)}
		<rect x="14" y="80" width="52" height="5" rx="2" fill="${g(c.potLo)}" opacity="0.6"/><rect x="20" y="92" width="40" height="4" rx="2" fill="${g(c.potLo)}" opacity="0.5"/>`;
}

export default {
	name: 'garden',
	ramp: {
		dark: ['#14070A', '#3A1616', '#7A3430', '#DA7A6C', '#FFD9D2'],
		light: ['#4A1A18', '#9E4440', '#E0948A', '#F8E0DC', '#FEF6F5'],
	},
	levels: {
		dark: {
			bg: 0.24, shadow: 0.03, shadowOp: 0.6, crumb: 0.16,
			pot: 0.5, potHi: 0.7, potLo: 0.34, rim: 0.56, soil: 0.14, stem: 0.4, leaf: 0.62, leafLo: 0.46, vein: 0.3,
			handle: 0.3, metal: 0.72, metalLo: 0.46, packet: 0.6,
		},
		light: {
			bg: 0.9, shadow: 0.45, shadowOp: 0.4, crumb: 0.5,
			pot: 0.6, potHi: 0.82, potLo: 0.46, rim: 0.66, soil: 0.32, stem: 0.5, leaf: 0.66, leafLo: 0.54, vein: 0.86,
			handle: 0.44, metal: 0.86, metalLo: 0.62, packet: 0.96,
		},
	},
	card: (c) => `
		<g fill="${g(c.crumb)}" opacity="0.6">${[[420, 214, 4], [442, 220, 3], [466, 212, 3.5], [492, 222, 2.6], [520, 216, 3], [700, 222, 3], [728, 216, 4]].map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}"/>`).join('')}</g>
		<g transform="translate(470,40) rotate(-10)">${packet(c)}</g>
		<g transform="translate(650,228)">${plant(c)}</g>
		<g transform="translate(560,200) rotate(-16) scale(0.85)">${trowel(c)}</g>`,
	icon: (c) => `<g transform="translate(0,40) scale(0.38)">${plant(c)}</g>`,
};
