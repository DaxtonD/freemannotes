// Work: a leather briefcase with a coffee mug and a document folder behind
// it, under a faint HUD frame (card). List icon: the briefcase. Slate blue.
import { g } from '../lib.mjs';

// briefcase centred on 0,0: body 220x150, handle on top
function briefcase(c) {
	return `
		<g transform="translate(10,14)" opacity="${c.shadowOp}" filter="url(#soft)"><rect x="-110" y="-75" width="220" height="150" rx="16" fill="${g(c.shadow)}"/></g>
		<path d="M-36,-74 V-90 Q-36,-104 -22,-104 H22 Q36,-104 36,-90 V-74" fill="none" stroke="${g(c.handle)}" stroke-width="13" stroke-linejoin="round"/>
		<path d="M-30,-92 Q-28,-98 -20,-98 H18" fill="none" stroke="${g(c.caseHi)}" stroke-width="3" stroke-linecap="round" opacity="0.6"/>
		<rect x="-110" y="-75" width="220" height="150" rx="16" fill="${g(c.case)}"/>
		<rect x="-110" y="-75" width="220" height="150" rx="16" filter="url(#paperTex)" opacity="0.12"/>
		<path d="M-110,-14 H110 V59 Q110,75 94,75 H-94 Q-110,75 -110,59 Z" fill="${g(c.caseLo)}" opacity="0.55"/>
		<path d="M-110,-14 H110" stroke="${g(c.seam)}" stroke-width="3"/>
		<rect x="-100" y="-65" width="200" height="130" rx="10" fill="none" stroke="${g(c.stitch)}" stroke-width="1.6" stroke-dasharray="5 4" opacity="0.7"/>
		<path d="M-96,-71 H96" stroke="${g(c.caseHi)}" stroke-width="3" stroke-linecap="round" opacity="0.5"/>
		${[-56, 56].map((x) => `<rect x="${x - 12}" y="-26" width="24" height="24" rx="4" fill="${g(c.metal)}"/><rect x="${x - 6}" y="-18" width="12" height="8" rx="2" fill="${g(c.metalLo)}"/>`).join('')}`;
}

function mug(c) {
	return `
		<g transform="translate(8,10)" opacity="${c.shadowOp}" filter="url(#tight)"><rect x="-30" y="-40" width="60" height="80" rx="8" fill="${g(c.shadow)}"/></g>
		<path d="M28,-20 Q52,-20 52,4 Q52,26 28,24" fill="none" stroke="${g(c.mug)}" stroke-width="9"/>
		<rect x="-30" y="-40" width="60" height="80" rx="8" fill="${g(c.mug)}"/>
		<rect x="-24" y="-40" width="10" height="76" rx="5" fill="${g(c.mugHi)}" opacity="0.5"/>
		<ellipse cx="0" cy="-40" rx="30" ry="7" fill="${g(c.coffee)}"/>
		<g fill="none" stroke="${g(c.steam)}" stroke-width="3" stroke-linecap="round" opacity="0.6">
			<path d="M-10,-54 c-6,-8 6,-14 0,-24"/><path d="M8,-56 c-6,-8 6,-14 0,-24"/>
		</g>`;
}

function folder(c) {
	return `
		<g transform="translate(10,12)" opacity="${c.shadowOp}" filter="url(#soft)"><rect x="0" y="0" width="200" height="150" rx="6" fill="${g(c.shadow)}"/></g>
		<rect x="14" y="-12" width="170" height="140" fill="${g(c.paper)}"/>
		<g fill="${g(c.ink)}" opacity="0.5"><rect x="30" y="6" width="100" height="5" rx="2"/><rect x="30" y="20" width="130" height="4" rx="2"/><rect x="30" y="32" width="120" height="4" rx="2"/></g>
		<path d="M0,10 H70 L84,0 H200 V150 H0 Z" fill="${g(c.folder)}"/>
		<path d="M0,10 H70 L84,0 H200" fill="none" stroke="${g(c.caseHi)}" stroke-width="2" opacity="0.5"/>`;
}

export default {
	name: 'work',
	ramp: {
		dark: ['#060A16', '#141E38', '#2C406E', '#6C86C0', '#D6E0F7'],
		light: ['#18233E', '#43598A', '#899DC6', '#DDE4F3', '#F6F8FD'],
	},
	levels: {
		dark: {
			bg: 0.22, frame: 0.4, shadow: 0.03, shadowOp: 0.6,
			case: 0.42, caseLo: 0.32, caseHi: 0.6, seam: 0.2, stitch: 0.56, handle: 0.3, metal: 0.66, metalLo: 0.4,
			mug: 0.5, mugHi: 0.7, coffee: 0.12, steam: 0.6, folder: 0.28, paper: 0.62, ink: 0.3,
		},
		light: {
			bg: 0.9, frame: 0.66, shadow: 0.45, shadowOp: 0.4,
			case: 0.64, caseLo: 0.56, caseHi: 0.82, seam: 0.44, stitch: 0.82, handle: 0.48, metal: 0.86, metalLo: 0.6,
			mug: 0.94, mugHi: 1, coffee: 0.3, steam: 0.6, folder: 0.72, paper: 0.98, ink: 0.5,
		},
	},
	card: (c) => `
		<g fill="none" stroke="${g(c.frame)}" stroke-width="1.8" opacity="0.6">
			<path d="M18,214 V40 Q18,30 28,30 H330"/><path d="M28,48 H120 M28,58 H90" opacity="0.7"/>
		</g>
		<g transform="translate(580,-10) rotate(8)">${folder(c)}</g>
		<g transform="translate(610,146) rotate(-4)">${briefcase(c)}</g>
		<g transform="translate(456,168)">${mug(c)}</g>`,
	icon: (c) => `<g transform="translate(0,8) scale(0.42)">${briefcase(c)}</g>`,
};
