// Household: two spray bottles and a paper-towel roll, hazard stripes and
// faint HUD rules (card only). Soft sage.
import { g, hazard } from '../lib.mjs';

// Spray bottle, origin at bottom centre, ~205 tall.
function spray(c) {
	const body = 'M-36,0 V-110 Q-36,-128 -20,-134 L-14,-150 H14 L20,-134 Q36,-128 36,-110 V0 Q36,8 28,8 H-28 Q-36,8 -36,0 Z';
	return `
		<g transform="translate(10,10)" opacity="${c.shadowOp}" filter="url(#soft)"><path d="${body}" fill="${g(c.shadow)}"/><rect x="-18" y="-198" width="46" height="40" fill="${g(c.shadow)}"/></g>
		<path d="${body}" fill="${g(c.bottle)}"/>
		<rect x="-28" y="-98" width="56" height="58" rx="4" fill="${g(c.label)}"/>
		<g fill="${g(c.labelInk)}" opacity="0.6"><rect x="-20" y="-88" width="40" height="5" rx="2"/><rect x="-20" y="-76" width="28" height="4" rx="2"/><rect x="-20" y="-56" width="34" height="4" rx="2"/></g>
		<rect x="-28" y="-124" width="8" height="118" rx="4" fill="${g(c.bottleHi)}" opacity="0.45"/>
		<rect x="-16" y="-166" width="32" height="18" rx="3" fill="${g(c.cap)}"/>
		<path d="M-18,-166 V-188 Q-18,-198 -8,-198 H28 Q38,-198 38,-188 V-178 Q38,-170 30,-168 H4 L-2,-166 Z" fill="${g(c.head)}"/>
		<rect x="-46" y="-194" width="30" height="11" rx="3" fill="${g(c.head)}"/>
		<path d="M-8,-166 Q-24,-150 -22,-128 L-13,-128 Q-14,-146 2,-164 Z" fill="${g(c.head)}"/>`;
}

function towel(c) {
	return `
		<g transform="translate(12,10)" opacity="${c.shadowOp}" filter="url(#soft)"><rect x="-50" y="-10" width="100" height="260" fill="${g(c.shadow)}"/></g>
		<rect x="-50" y="0" width="100" height="250" fill="${g(c.towel)}"/>
		<rect x="-50" y="0" width="100" height="250" fill="url(#emboss)" opacity="0.7"/>
		<rect x="-50" y="0" width="22" height="250" fill="${g(c.towelLo)}" opacity="0.35"/>
		<rect x="22" y="0" width="28" height="250" fill="${g(c.towelLo)}" opacity="0.25"/>
		<ellipse cx="0" cy="0" rx="50" ry="14" fill="${g(c.towelHi)}"/>
		<ellipse cx="0" cy="0" rx="17" ry="5.5" fill="${g(c.core)}"/>`;
}

export default {
	name: 'household',
	ramp: {
		dark: ['#0A0E0A', '#1F271E', '#40503E', '#93AE8E', '#E5F0E1'],
		light: ['#25301F', '#56664E', '#98A890', '#E3EBDF', '#F7FAF5'],
	},
	levels: {
		dark: {
			bg: 0.24, hazard: 0.44, hazardOp: 0.55, rule: 0.36, shadow: 0.03, shadowOp: 0.6,
			bottle: 0.42, bottleHi: 0.6, label: 0.54, labelInk: 0.28, cap: 0.3, head: 0.24,
			towel: 0.5, towelLo: 0.2, towelHi: 0.58, core: 0.22, dimple: 0.42,
		},
		light: {
			bg: 0.9, hazard: 0.66, hazardOp: 0.6, rule: 0.72, shadow: 0.45, shadowOp: 0.4,
			bottle: 0.62, bottleHi: 0.82, label: 0.92, labelInk: 0.5, cap: 0.48, head: 0.4,
			towel: 0.76, towelLo: 0.46, towelHi: 0.86, core: 0.5, dimple: 0.7,
		},
	},
	defs: (c) => `<pattern id="emboss" width="10" height="10" patternUnits="userSpaceOnUse"><circle cx="5" cy="5" r="1.8" fill="${g(c.dimple)}"/></pattern>`,
	card: (c) => `
		<g stroke="${g(c.rule)}" stroke-width="1.4" opacity="0.6"><path d="M24,86 H220 M24,98 H160 M24,110 H190"/></g>
		${hazard(c, 0, 184, 240, 22)}
		<g transform="translate(736,40) scale(1.18,1)">${towel(c)}</g>
		<g transform="translate(556,252) scale(1.25)">${spray(c)}</g>
		<g transform="translate(652,256) scale(0.95)">${spray(c)}</g>`,
	icon: (c) => `
		<g transform="translate(20,-30) scale(0.34,0.26)">${towel(c)}</g>
		<g transform="translate(-10,38) scale(0.38)">${spray(c)}</g>`,
};
