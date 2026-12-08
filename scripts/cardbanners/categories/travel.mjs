// Travel: dot-matrix world map, an airplane on a dashed route and a stamped
// postcard. Sky blue.
import { g, f } from '../lib.mjs';

// rough continents as ellipses (card coords) -> dot matrix
const LAND = [
	[215, 80, 72, 38, -8], [252, 122, 30, 22, 30], [305, 44, 20, 11, 0],
	[292, 168, 26, 44, 18], [415, 72, 30, 19, 0], [426, 142, 36, 48, 0],
	[532, 80, 96, 38, 0], [500, 124, 16, 19, 0], [574, 128, 20, 13, 0], [622, 182, 32, 17, 0],
];
function inLand(x, y) {
	return LAND.some(([cx, cy, rx, ry, rot]) => {
		const a = (rot * Math.PI) / 180, dx = x - cx, dy = y - cy;
		const u = dx * Math.cos(a) + dy * Math.sin(a), v = -dx * Math.sin(a) + dy * Math.cos(a);
		return (u * u) / (rx * rx) + (v * v) / (ry * ry) <= 1;
	});
}
function map(c) {
	let dots = '';
	for (let y = 30; y < 214; y += 9) for (let x = 120; x < 690; x += 9) if (inLand(x, y)) dots += `<circle cx="${x}" cy="${y}" r="1.9"/>`;
	return `<g fill="${g(c.dot)}" opacity="0.75">${dots}</g>`;
}

// airplane, top view, nose pointing +x, ~90x88
const PLANE = 'M-40,0 C-40,-5 -30,-6 -20,-6 H30 C40,-6 48,-3 50,0 C48,3 40,6 30,6 H-20 C-30,6 -40,5 -40,0 Z M2,-5 L-14,-44 H-4 L24,-5 Z M2,5 L-14,44 H-4 L24,5 Z M-28,-4 L-38,-18 H-32 L-18,-4 Z M-28,4 L-38,18 H-32 L-18,4 Z';
const plane = (c) => `
	<path d="${PLANE}" transform="translate(5,8)" fill="${g(c.shadow)}" opacity="${c.shadowOp}" filter="url(#tight)"/>
	<path d="${PLANE}" fill="${g(c.plane)}"/>
	<path d="M-30,-1.5 H36" stroke="${g(c.planeHi)}" stroke-width="2" stroke-linecap="round" opacity="0.6"/>`;

function postcard(c) {
	return `
		<g transform="translate(10,12)" opacity="${c.shadowOp}" filter="url(#soft)"><rect x="-120" y="-70" width="240" height="140" rx="4" fill="${g(c.shadow)}"/></g>
		<rect x="-120" y="-70" width="240" height="140" rx="4" fill="${g(c.paper)}"/>
		<rect x="-120" y="-70" width="240" height="140" rx="4" filter="url(#paperTex)" opacity="0.1"/>
		<path d="M0,-52 V56" stroke="${g(c.ink)}" stroke-width="1.5" opacity="0.5"/>
		<g fill="${g(c.ink)}" opacity="0.5">
			<rect x="-104" y="-44" width="80" height="4" rx="2"/><rect x="-104" y="-30" width="60" height="4" rx="2"/><rect x="-104" y="-16" width="86" height="4" rx="2"/><rect x="-104" y="-2" width="50" height="4" rx="2"/>
			<rect x="16" y="14" width="86" height="3" rx="1.5"/><rect x="16" y="30" width="70" height="3" rx="1.5"/><rect x="16" y="46" width="80" height="3" rx="1.5"/>
		</g>
		<rect x="62" y="-58" width="44" height="52" fill="${g(c.stamp)}"/>
		<rect x="62" y="-58" width="44" height="52" fill="none" stroke="${g(c.paper)}" stroke-width="3" stroke-dasharray="2 3"/>
		<path d="M70,-24 l10,-14 l8,8 l10,-16" fill="none" stroke="${g(c.paper)}" stroke-width="2" opacity="0.7"/>
		<g fill="none" stroke="${g(c.ink)}" stroke-width="2" opacity="0.55">
			<circle cx="50" cy="-20" r="22"/><circle cx="50" cy="-20" r="16"/>
			<path d="M20,-34 q8,-5 16,0 t16,0 t16,0 M18,-6 q8,-5 16,0 t16,0 t16,0"/>
		</g>
		<rect x="-104" y="24" width="72" height="30" rx="3" fill="none" stroke="${g(c.ink)}" stroke-width="2" opacity="0.4" transform="rotate(-6,-68,39)"/>`;
}

export default {
	name: 'travel',
	ramp: {
		dark: ['#040C17', '#0C2139', '#1C4874', '#5698D2', '#D2E8FB'],
		light: ['#0D2A48', '#386C9E', '#80B0DA', '#DCEAF7', '#F5FAFE'],
	},
	levels: {
		dark: { bg: 0.22, dot: 0.42, route: 0.5, plane: 0.68, planeHi: 0.84, paper: 0.56, ink: 0.26, stamp: 0.34, shadow: 0.03, shadowOp: 0.6 },
		light: { bg: 0.9, dot: 0.72, route: 0.6, plane: 0.5, planeHi: 0.7, paper: 0.98, ink: 0.5, stamp: 0.66, shadow: 0.45, shadowOp: 0.4 },
	},
	card: (c) => `
		${map(c)}
		<path d="M360,120 Q520,10 708,46" fill="none" stroke="${g(c.route)}" stroke-width="2.4" stroke-dasharray="2 9" stroke-linecap="round" opacity="0.8"/>
		<g transform="translate(662,158) rotate(-8)">${postcard(c)}</g>
		<g transform="translate(738,44) rotate(-12) scale(0.62)">${plane(c)}</g>`,
	icon: (c) => `<g transform="translate(2,0) rotate(-22) scale(0.86)">${plane(c)}</g>`,
};
