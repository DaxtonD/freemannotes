// Security: a heavy padlock with a keyhole and a key on a ring, faint
// masked-password dots and hazard stripes (card). List icon: the padlock.
// Wine.
import { g, hazard } from '../lib.mjs';

// padlock, body centred on 0,0 (body 150x120, shackle above)
function padlock(c) {
	return `
		<g transform="translate(10,12)" opacity="${c.shadowOp}" filter="url(#soft)" fill="${g(c.shadow)}"><rect x="-75" y="-50" width="150" height="120" rx="16"/><path d="M-48,-50 V-82 A48,48 0 0 1 48,-82 V-50 H28 V-82 A28,28 0 0 0 -28,-82 V-50 Z"/></g>
		<path d="M-48,-48 V-82 A48,48 0 0 1 48,-82 V-48 H28 V-82 A28,28 0 0 0 -28,-82 V-48 Z" fill="${g(c.shackle)}"/>
		<path d="M-40,-60 V-82 A40,40 0 0 1 -8,-121" fill="none" stroke="${g(c.shackleHi)}" stroke-width="4" stroke-linecap="round" opacity="0.6"/>
		<rect x="-75" y="-50" width="150" height="120" rx="16" fill="${g(c.body)}"/>
		<rect x="-75" y="-50" width="150" height="22" rx="10" fill="${g(c.bodyHi)}" opacity="0.4"/>
		<rect x="-75" y="48" width="150" height="22" rx="10" fill="${g(c.bodyLo)}" opacity="0.5"/>
		${[-56, 56].map((x) => `<circle cx="${x}" cy="-32" r="4" fill="${g(c.bodyLo)}"/><circle cx="${x}" cy="52" r="4" fill="${g(c.bodyLo)}"/>`).join('')}
		<circle cx="0" cy="2" r="16" fill="${g(c.keyhole)}"/>
		<path d="M-7,10 L-11,40 H11 L7,10 Z" fill="${g(c.keyhole)}"/>`;
}

// key, bow (ring end) at 0,0, blade along +x
function key(c) {
	const art = (fill) => `<path d="M0,-24 a24,24 0 1 0 0.01,0 Z M0,-10 a10,10 0 1 1 -0.01,0 Z" fill-rule="evenodd" fill="${fill}"/>
		<path d="M22,-6 H150 V6 H140 V20 H128 V6 H118 V16 H106 V6 H22 Z" fill="${fill}"/>`;
	return `<g transform="translate(5,8)" opacity="${c.shadowOp}" filter="url(#tight)">${art(g(c.shadow))}</g>${art(g(c.key))}
		<path d="M26,-3 H146" stroke="${g(c.keyHi)}" stroke-width="2" opacity="0.7"/>`;
}

const dots = (c) => {
	let s = '';
	for (let i = 0; i < 10; i++) s += `<circle cx="${40 + i * 26}" cy="96" r="8"/>`;
	return `<rect x="22" y="74" width="296" height="44" rx="10" fill="none" stroke="${g(c.field)}" stroke-width="2" opacity="0.6"/>
		<g fill="${g(c.field)}" opacity="0.7">${s}</g>
		<rect x="312" y="84" width="3" height="24" fill="${g(c.field)}" opacity="0.8"/>`;
};

export default {
	name: 'security',
	ramp: {
		dark: ['#14040A', '#38101E', '#6E2038', '#C2506E', '#F6D2DC'],
		light: ['#420E1E', '#8A2C48', '#CC7A90', '#F3DCE2', '#FDF5F7'],
	},
	levels: {
		dark: {
			bg: 0.24, field: 0.42, hazard: 0.46, hazardOp: 0.6, shadow: 0.03, shadowOp: 0.6,
			body: 0.48, bodyHi: 0.74, bodyLo: 0.3, shackle: 0.64, shackleHi: 0.86, keyhole: 0.12, key: 0.66, keyHi: 0.86,
		},
		light: {
			bg: 0.9, field: 0.66, hazard: 0.66, hazardOp: 0.6, shadow: 0.45, shadowOp: 0.4,
			body: 0.56, bodyHi: 0.8, bodyLo: 0.42, shackle: 0.72, shackleHi: 0.92, keyhole: 0.26, key: 0.62, keyHi: 0.86,
		},
	},
	card: (c) => `
		${dots(c)}
		${hazard(c, 0, 184, 240, 22)}
		<g transform="translate(648,140)">${padlock(c)}</g>
		<g transform="translate(722,168) rotate(-34) scale(0.72)">${key(c)}</g>`,
	icon: (c) => `<g transform="translate(0,14) scale(0.38)">${padlock(c)}</g>`,
};
