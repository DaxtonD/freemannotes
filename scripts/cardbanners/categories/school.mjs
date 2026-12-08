// School: blueprint grid with chalk geometry (triangle, compass circle,
// formula squiggles) and a pencil lying diagonally. Chalkboard green.
import { g } from '../lib.mjs';

// Pencil in local coords: tip at 0,0, body along +x (length ~300).
function pencil(c) {
	return `
		<path d="M0,0 L46,-11 L46,11 Z" fill="${g(c.wood)}"/>
		<path d="M0,0 L14,-3.4 L14,3.4 Z" fill="${g(c.lead)}"/>
		<path d="M46,-11 L290,-11 L290,11 L46,11 Z" fill="${g(c.pencil)}"/>
		<path d="M46,-11 L290,-11 L290,-3.5 L46,-3.5 Z" fill="${g(c.pencilHi)}" opacity="0.8"/>
		<path d="M46,4 L290,4 L290,11 L46,11 Z" fill="${g(c.pencilLo)}"/>
		<path d="M46,-11 Q52,-6 46,0 Q52,6 46,11" fill="none" stroke="${g(c.pencilLo)}" stroke-width="2"/>
		<rect x="290" y="-12" width="26" height="24" fill="${g(c.ferrule)}"/>
		<path d="M296,-12 V12 M304,-12 V12" stroke="${g(c.pencilLo)}" stroke-width="1.5"/>
		<path d="M316,-12 H330 Q338,-12 338,0 Q338,12 330,12 H316 Z" fill="${g(c.eraser)}"/>`;
}

function sketches(c) {
	return `
	<g fill="none" stroke="${g(c.chalk)}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" opacity="0.85">
		<!-- triangle with right-angle mark -->
		<path d="M296,198 L354,108 L410,198 Z"/>
		<path d="M354,108 L354,198" stroke-dasharray="4 5" opacity="0.7"/>
		<path d="M354,186 h12 v12" opacity="0.8"/>
		<!-- compass circle with crosshair -->
		<circle cx="560" cy="140" r="52"/>
		<path d="M490,140 H630 M560,70 V210" opacity="0.7"/>
		<path d="M560,140 L598,104" />
		<circle cx="560" cy="140" r="3" fill="${g(c.chalk)}"/>
		<!-- formula squiggles -->
		<path d="M60,96 c6,-10 12,10 18,0 m8,-6 v12 m-6,-6 h12 m10,-6 l10,12 m0,-12 l-10,12 m18,-4 c4,-8 10,-8 12,0 c2,6 -10,8 -12,0" opacity="0.6"/>
		<path d="M60,124 h28 m8,0 c4,-8 10,-8 12,0 m10,-4 h14 m-7,-7 v14 m12,-3 l6,-12 l6,12" opacity="0.5"/>
		<path d="M430,70 c6,-10 12,10 18,0 m10,-6 l8,12 m0,-12 l-8,12 m14,-6 h10" opacity="0.5"/>
	</g>`;
}

export default {
	name: 'school',
	ground: 'grid',
	ramp: {
		dark: ['#04100B', '#0F271D', '#244C3A', '#5C9178', '#CFEADC'],
		light: ['#123024', '#3C6A55', '#80AE98', '#DBEDE3', '#F5FBF8'],
	},
	levels: {
		dark: {
			bg: 0.24, grid: 0.36, gridOp: 0.45, chalk: 0.68, shadow: 0.03, shadowOp: 0.6,
			pencil: 0.2, pencilHi: 0.3, pencilLo: 0.12, wood: 0.56, lead: 0.1, ferrule: 0.55, eraser: 0.38,
		},
		light: {
			bg: 0.9, grid: 0.78, gridOp: 0.6, chalk: 0.5, shadow: 0.45, shadowOp: 0.4,
			pencil: 0.36, pencilHi: 0.48, pencilLo: 0.26, wood: 0.78, lead: 0.2, ferrule: 0.72, eraser: 0.6,
		},
	},
	card: (c) => `
		${sketches(c)}
		<g transform="translate(646,226) rotate(-62)">
			<g transform="translate(8,12)" opacity="${c.shadowOp}" filter="url(#tight)"><path d="M0,0 L46,-11 L338,-11 L338,11 L46,11 Z" fill="${g(c.shadow)}"/></g>
			${pencil(c)}
		</g>`,
	// pencil over a small compass circle
	icon: (c) => `
		<circle cx="-6" cy="4" r="30" fill="none" stroke="${g(c.chalk)}" stroke-width="2.4" opacity="0.8"/>
		<path d="M-44,4 H32 M-6,-34 V42" stroke="${g(c.chalk)}" stroke-width="1.8" opacity="0.55"/>
		<g transform="translate(-22,36) rotate(-52) scale(0.27)">
			<g transform="translate(8,12)" opacity="${c.shadowOp}" filter="url(#tight)"><path d="M0,0 L46,-11 L338,-11 L338,11 L46,11 Z" fill="${g(c.shadow)}"/></g>
			${pencil(c)}
		</g>`,
};
