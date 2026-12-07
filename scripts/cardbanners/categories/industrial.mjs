// Industrial ("blank industrial"): an intentionally empty brushed-steel
// plate with seams, corner rivets and a barcode (card). The list variant
// is texture only: there is no object, by design. Neutral steel grey.
import { g, barcode } from '../lib.mjs';

const brushed = (W, H) => `<rect width="${W}" height="${H}" filter="url(#brushed)" opacity="0.5"/>`;
const rivet = (c, x, y) => `<circle cx="${x + 1}" cy="${y + 2}" r="5" fill="${g(c.shadow)}" opacity="0.5"/><circle cx="${x}" cy="${y}" r="5" fill="${g(c.rivet)}"/><circle cx="${x - 1.5}" cy="${y - 1.5}" r="1.8" fill="${g(c.rivetHi)}" opacity="0.8"/>`;

export default {
	name: 'industrial',
	ramp: {
		dark: ['#0B0C0D', '#22252A', '#464B52', '#9AA2AC', '#E6EAEE'],
		light: ['#2C3036', '#5E646C', '#A0A6AE', '#E4E7EA', '#F8F9FA'],
	},
	levels: {
		dark: { bg: 0.25, seam: 0.14, seamHi: 0.36, rivet: 0.42, rivetHi: 0.7, barcode: 0.48, shadow: 0.04, scratch: 0.4 },
		light: { bg: 0.9, seam: 0.7, seamHi: 0.97, rivet: 0.74, rivetHi: 0.98, barcode: 0.62, shadow: 0.5, scratch: 0.96 },
	},
	defs: () => `
		<filter id="brushed" x="0" y="0" width="100%" height="100%">
			<feTurbulence type="fractalNoise" baseFrequency="0.002 0.7" numOctaves="2" seed="12"/>
			<feColorMatrix type="matrix" values="0 0 0 0 0.5  0 0 0 0 0.5  0 0 0 0 0.5  1.6 0 0 0 -0.6"/>
		</filter>`,
	card: (c) => `
		${brushed(800, 230)}
		<g stroke-width="2"><path d="M532,0 V230" stroke="${g(c.seam)}"/><path d="M534,0 V230" stroke="${g(c.seamHi)}" opacity="0.5"/></g>
		<g fill="none" stroke="${g(c.scratch)}" stroke-width="0.9" opacity="0.35" stroke-linecap="round">
			<path d="M120,60 l70,-16 M300,150 l90,-30 M610,90 l60,-20 M660,170 l40,12"/>
		</g>
		${rivet(c, 516, 18)}${rivet(c, 516, 212)}${rivet(c, 550, 18)}${rivet(c, 550, 212)}${rivet(c, 784, 18)}${rivet(c, 784, 212)}
		${barcode(c, 22, 196, 16, 29)}`,
	icon: () => brushed(1000, 240).replace('<rect ', '<rect x="-880" y="-120" '),
};
