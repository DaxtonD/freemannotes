// Industrial: brushed steel plate with seams and rivets, a flanged pipe run
// with a valve handwheel and a pressure gauge, hazard stripes (card).
// List icon: pressure gauge on a flanged pipe stub. Neutral steel grey.
import { g, f, barcode, hazard } from '../lib.mjs';

const brushed = (W, H, x = 0, y = 0) => `<rect x="${x}" y="${y}" width="${W}" height="${H}" filter="url(#brushed)" opacity="0.35"/>`;
const rivet = (c, x, y, r = 5) => `<circle cx="${x + 1}" cy="${y + 2}" r="${r}" fill="${g(c.shadow)}" opacity="0.5"/><circle cx="${x}" cy="${y}" r="${r}" fill="${g(c.rivet)}"/><circle cx="${x - r * 0.3}" cy="${y - r * 0.3}" r="${r * 0.36}" fill="${g(c.rivetHi)}" opacity="0.8"/>`;

// horizontal pipe segment from x0 to x1 centred on y, diameter d
const pipe = (c, x0, x1, y, d) => `
	<rect x="${x0}" y="${y - d / 2}" width="${x1 - x0}" height="${d}" fill="${g(c.pipe)}"/>
	<rect x="${x0}" y="${y - d / 2 + d * 0.12}" width="${x1 - x0}" height="${d * 0.18}" fill="${g(c.pipeHi)}" opacity="0.7"/>
	<rect x="${x0}" y="${y + d / 2 - d * 0.26}" width="${x1 - x0}" height="${d * 0.26}" fill="${g(c.pipeLo)}" opacity="0.8"/>`;
const vpipe = (c, x, y0, y1, d) => `
	<rect x="${x - d / 2}" y="${y0}" width="${d}" height="${y1 - y0}" fill="${g(c.pipe)}"/>
	<rect x="${x - d / 2 + d * 0.14}" y="${y0}" width="${d * 0.2}" height="${y1 - y0}" fill="${g(c.pipeHi)}" opacity="0.7"/>
	<rect x="${x + d / 2 - d * 0.26}" y="${y0}" width="${d * 0.26}" height="${y1 - y0}" fill="${g(c.pipeLo)}" opacity="0.8"/>`;
// flange collar on a horizontal pipe at x
const flange = (c, x, y, d) => `
	<rect x="${x - 7}" y="${y - d / 2 - 9}" width="14" height="${d + 18}" rx="3" fill="${g(c.flange)}"/>
	<rect x="${x - 7}" y="${y - d / 2 - 9}" width="4" height="${d + 18}" rx="2" fill="${g(c.pipeHi)}" opacity="0.5"/>
	<circle cx="${x}" cy="${y - d / 2 - 3}" r="2.6" fill="${g(c.bolt)}"/><circle cx="${x}" cy="${y + d / 2 + 3}" r="2.6" fill="${g(c.bolt)}"/>`;

function wheel(c, R = 46) {
	const spokes = [0, 72, 144, 216, 288].map((a) => `<path d="M0,0 L${f(Math.cos(a * Math.PI / 180) * R)},${f(Math.sin(a * Math.PI / 180) * R)}" />`).join('');
	return `
		<g transform="translate(6,8)" opacity="${c.shadowOp}" filter="url(#tight)" fill="none" stroke="${g(c.shadow)}" stroke-width="10"><circle r="${R}"/>${spokes}</g>
		<g fill="none" stroke="${g(c.wheel)}" stroke-linecap="round"><g stroke-width="8">${spokes}</g><circle r="${R}" stroke-width="11"/></g>
		<circle r="${R}" fill="none" stroke="${g(c.wheelHi)}" stroke-width="2.5" opacity="0.6" stroke-dasharray="${f(R * 1.4)} ${f(R * 5)}" transform="rotate(200)"/>
		<circle r="13" fill="${g(c.wheel)}"/><circle r="5" fill="${g(c.bolt)}"/>`;
}

function gauge(c, R = 44) {
	let ticks = '';
	for (let i = 0; i <= 10; i++) {
		const a = (-225 + i * 27) * Math.PI / 180, r0 = R * (i % 5 ? 0.66 : 0.58), r1 = R * 0.76;
		ticks += `M${f(Math.cos(a) * r0)},${f(Math.sin(a) * r0)} L${f(Math.cos(a) * r1)},${f(Math.sin(a) * r1)} `;
	}
	const na = -40 * Math.PI / 180;
	return `
		<circle r="${R + 2}" transform="translate(6,8)" fill="${g(c.shadow)}" opacity="${c.shadowOp}" filter="url(#tight)"/>
		<circle r="${R}" fill="${g(c.bezel)}"/>
		<circle r="${R * 0.84}" fill="${g(c.face)}"/>
		<path d="M${f(-R * 0.62)},${f(-R * 0.24)} A${R * 0.66},${R * 0.66} 0 0 1 ${f(-R * 0.12)},${f(-R * 0.66)}" fill="none" stroke="${g(c.faceHi)}" stroke-width="3" opacity="0.7"/>
		<path d="${ticks}" stroke="${g(c.tick)}" stroke-width="2.4" stroke-linecap="round"/>
		<path d="M${f(Math.cos(na) * R * 0.18)},${f(Math.sin(na) * R * 0.18 + 6)} L${f(Math.cos(na) * R * 0.7)},${f(Math.sin(na) * R * 0.7)}" stroke="${g(c.needle)}" stroke-width="3.4" stroke-linecap="round"/>
		<circle r="${R * 0.12}" fill="${g(c.needle)}"/>
		<circle r="${R}" fill="none" stroke="${g(c.wheelHi)}" stroke-width="2" opacity="0.45"/>`;
}

export default {
	name: 'industrial',
	ramp: {
		dark: ['#0B0C0D', '#22252A', '#464B52', '#9AA2AC', '#E6EAEE'],
		light: ['#2C3036', '#5E646C', '#A0A6AE', '#E4E7EA', '#F8F9FA'],
	},
	levels: {
		dark: {
			bg: 0.25, seam: 0.14, seamHi: 0.36, rivet: 0.42, rivetHi: 0.7, barcode: 0.48, shadow: 0.04, shadowOp: 0.6,
			hazard: 0.44, hazardOp: 0.6, pipe: 0.4, pipeHi: 0.58, pipeLo: 0.26, flange: 0.34, bolt: 0.6,
			wheel: 0.56, wheelHi: 0.78, bezel: 0.3, face: 0.66, faceHi: 0.86, tick: 0.24, needle: 0.12,
		},
		light: {
			bg: 0.9, seam: 0.7, seamHi: 0.97, rivet: 0.74, rivetHi: 0.98, barcode: 0.62, shadow: 0.5, shadowOp: 0.4,
			hazard: 0.66, hazardOp: 0.6, pipe: 0.62, pipeHi: 0.82, pipeLo: 0.48, flange: 0.54, bolt: 0.8,
			wheel: 0.44, wheelHi: 0.7, bezel: 0.42, face: 0.97, faceHi: 1, tick: 0.4, needle: 0.24,
		},
	},
	defs: () => `
		<filter id="brushed" x="0" y="0" width="100%" height="100%">
			<feTurbulence type="fractalNoise" baseFrequency="0.002 0.7" numOctaves="2" seed="12"/>
			<feColorMatrix type="matrix" values="0 0 0 0 0.5  0 0 0 0 0.5  0 0 0 0 0.5  1.6 0 0 0 -0.6"/>
		</filter>`,
	card: (c) => `
		${brushed(800, 230)}
		<g stroke-width="2"><path d="M400,0 V230" stroke="${g(c.seam)}"/><path d="M402,0 V230" stroke="${g(c.seamHi)}" opacity="0.5"/></g>
		${rivet(c, 386, 16)}${rivet(c, 386, 214)}${rivet(c, 416, 16)}${rivet(c, 416, 214)}
		${hazard(c, 0, 184, 240, 22)}
		${barcode(c, 22, 150, 16, 29)}
		<!-- pipe run: shadow, horizontal main, riser to the valve, stem to the gauge -->
		<rect x="440" y="160" width="360" height="40" transform="translate(6,10)" fill="${g(c.shadow)}" opacity="${c.shadowOp}" filter="url(#soft)"/>
		${vpipe(c, 586, 80, 162, 26)}
		${vpipe(c, 724, 110, 162, 16)}
		${pipe(c, 440, 800, 178, 36)}
		${flange(c, 470, 178, 36)}${flange(c, 652, 178, 36)}${flange(c, 790, 178, 36)}
		<rect x="570" y="140" width="32" height="18" rx="3" fill="${g(c.flange)}"/>
		<g transform="translate(586,74)">${wheel(c)}</g>
		<g transform="translate(724,78)">${gauge(c)}</g>`,
	// pressure gauge on a short flanged pipe stub
	icon: (c) => `
		<rect x="-44" y="18" width="88" height="18" transform="translate(4,6)" fill="${g(c.shadow)}" opacity="${c.shadowOp}" filter="url(#tight)"/>
		${vpipe(c, 0, -4, 20, 9)}
		${pipe(c, -44, 44, 27, 18)}
		${flange(c, -32, 27, 18)}${flange(c, 32, 27, 18)}
		<g transform="translate(0,-12)">${gauge(c, 26)}</g>`,
};
