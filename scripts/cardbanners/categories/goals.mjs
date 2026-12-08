// Goals: an archery-style target with a dart in the bullseye, a trophy, and
// a rising milestone path with flags (card). List icon: target + dart. Gold.
import { g } from '../lib.mjs';

function target(c, R = 80) {
	const rings = [1, 0.8, 0.6, 0.4, 0.2].map((k, i) => `<circle r="${R * k}" fill="${g(i % 2 ? c.ringB : c.ringA)}"/>`).join('');
	return `
		<circle r="${R}" transform="translate(8,10)" fill="${g(c.shadow)}" opacity="${c.shadowOp}" filter="url(#tight)"/>
		${rings}
		<circle r="${R}" fill="none" stroke="${g(c.ringHi)}" stroke-width="3" opacity="0.5"/>
		<path d="M${-R * 0.7},${-R * 0.5} A${R * 0.86},${R * 0.86} 0 0 1 ${-R * 0.2},${-R * 0.84}" fill="none" stroke="${g(c.ringHi)}" stroke-width="4" stroke-linecap="round" opacity="0.6"/>`;
}

// dart with its tip at 0,0, flying in from the upper right
function dart(c, s = 1) {
	return `<g transform="rotate(-38) scale(${s})">
		<path d="M0,0 L18,-4 V4 Z" fill="${g(c.dartTip)}"/>
		<rect x="18" y="-5" width="54" height="10" rx="4" fill="${g(c.dart)}"/>
		<rect x="22" y="-5" width="46" height="3" fill="${g(c.ringHi)}" opacity="0.5"/>
		<path d="M68,0 L96,-22 L104,-22 L86,0 Z M68,0 L96,22 L104,22 L86,0 Z" fill="${g(c.flight)}"/>
	</g>`;
}

function trophy(c) {
	return `
		<g transform="translate(8,10)" opacity="${c.shadowOp}" filter="url(#tight)" fill="${g(c.shadow)}"><path d="M-40,-90 H40 C40,-40 20,-24 0,-24 C-20,-24 -40,-40 -40,-90 Z"/><rect x="-34" y="-8" width="68" height="18"/></g>
		<path d="M-40,-80 C-66,-80 -66,-44 -32,-42 M40,-80 C66,-80 66,-44 32,-42" fill="none" stroke="${g(c.cupLo)}" stroke-width="8" stroke-linecap="round"/>
		<path d="M-40,-90 H40 C40,-40 20,-24 0,-24 C-20,-24 -40,-40 -40,-90 Z" fill="${g(c.cup)}"/>
		<path d="M-30,-84 C-30,-56 -20,-40 -8,-34" fill="none" stroke="${g(c.ringHi)}" stroke-width="6" stroke-linecap="round" opacity="0.5"/>
		<rect x="-7" y="-26" width="14" height="18" fill="${g(c.cupLo)}"/>
		<rect x="-26" y="-10" width="52" height="10" rx="2" fill="${g(c.cup)}"/>
		<rect x="-34" y="0" width="68" height="14" rx="2" fill="${g(c.base)}"/>
		<path d="M0,-74 l5,10 l11,1 l-8,8 l2,11 l-10,-5 l-10,5 l2,-11 l-8,-8 l11,-1 Z" fill="${g(c.cupLo)}" opacity="0.7"/>`;
}

export default {
	name: 'goals',
	ramp: {
		dark: ['#120E02', '#33280A', '#6E5414', '#E6B42C', '#FFEDB8'],
		light: ['#3E2E06', '#8A6A14', '#D4AE50', '#F6EBC8', '#FEFAEE'],
	},
	levels: {
		dark: {
			bg: 0.24, path: 0.44, shadow: 0.03, shadowOp: 0.6,
			ringA: 0.56, ringB: 0.3, ringHi: 0.86, dart: 0.2, dartTip: 0.6, flight: 0.7,
			cup: 0.66, cupLo: 0.46, base: 0.3,
		},
		light: {
			bg: 0.9, path: 0.66, shadow: 0.45, shadowOp: 0.4,
			ringA: 0.66, ringB: 0.92, ringHi: 1, dart: 0.32, dartTip: 0.5, flight: 0.5,
			cup: 0.68, cupLo: 0.5, base: 0.4,
		},
	},
	card: (c) => `
		<g fill="none" stroke="${g(c.path)}" stroke-width="2.4" stroke-linecap="round" opacity="0.7">
			<path d="M30,206 C110,200 150,170 210,160 S330,120 400,70" stroke-dasharray="2 9"/>
			${[[210, 160], [310, 120], [400, 70]].map(([x, y]) => `<path d="M${x},${y} V${y - 34}"/><path d="M${x},${y - 34} l20,7 l-20,7" fill="${g(c.path)}"/>`).join('')}
		</g>
		<g transform="translate(612,118)">${target(c)}</g>
		<g transform="translate(612,118)">${dart(c)}</g>
		<g transform="translate(748,212)">${trophy(c)}</g>`,
	icon: (c) => `<g transform="translate(-6,8) scale(0.44)">${target(c)}${dart(c, 0.9)}</g>`,
};
