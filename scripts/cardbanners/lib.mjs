// Shared helpers for the card-banner generator. See README.md.

export const CARD = { W: 800, H: 230 };
export const WIDE = { W: 1000, H: 240, X: 880, Y: 120 };

/** grey level 0..1 -> #rrggbb */
export const g = (l) => {
	const v = Math.round(Math.min(1, Math.max(0, l)) * 255).toString(16).padStart(2, '0');
	return `#${v}${v}${v}`;
};
export const f = (n) => Number(Number(n).toFixed(2));
/** deterministic RNG so every build is byte-identical */
export function rng(seed) {
	let s = seed >>> 0;
	return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

const hexToRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);

/** grey -> category ramp (5 stops, dark to light) */
export function tintFilter(ramp) {
	const rgb = ramp.map(hexToRgb);
	const ch = (i) => rgb.map((c) => f(c[i])).join(' ');
	return `<filter id="tint" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
			<feColorMatrix type="matrix" values="0.3 0.59 0.11 0 0  0.3 0.59 0.11 0 0  0.3 0.59 0.11 0 0  0 0 0 1 0"/>
			<feComponentTransfer><feFuncR type="table" tableValues="${ch(0)}"/><feFuncG type="table" tableValues="${ch(1)}"/><feFuncB type="table" tableValues="${ch(2)}"/></feComponentTransfer>
		</filter>`;
}

/** filters/gradients every banner can use */
export function commonDefs(W, H, vignette) {
	return `
		<filter id="grit" x="0" y="0" width="100%" height="100%">
			<feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="1" seed="6" stitchTiles="stitch"/>
			<feColorMatrix type="matrix" values="0 0 0 0 0.5  0 0 0 0 0.5  0 0 0 0 0.5  1.2 0 0 0 -0.35"/>
		</filter>
		<filter id="grunge" x="0" y="0" width="100%" height="100%">
			<feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="3" seed="4"/>
			<feColorMatrix type="matrix" values="0 0 0 0 0.5  0 0 0 0 0.5  0 0 0 0 0.5  2.2 0 0 0 -1"/>
		</filter>
		<filter id="woodGrain" x="0" y="0" width="100%" height="100%">
			<feTurbulence type="fractalNoise" baseFrequency="0.0025 0.045" numOctaves="2" seed="2"/>
			<feColorMatrix type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  -1.4 0 0 0 0.8"/>
		</filter>
		<filter id="paperTex" x="0" y="0" width="100%" height="100%">
			<feTurbulence type="fractalNoise" baseFrequency="0.05" numOctaves="2" seed="9"/>
			<feColorMatrix type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  -1.6 0 0 0 0.95"/>
		</filter>
		<filter id="soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="7"/></filter>
		<filter id="tight" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="2.5"/></filter>
		<filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="6"/></filter>
		<radialGradient id="vig" cx="0.62" cy="0.5" r="0.8" gradientTransform="translate(0.62,0.5) scale(1,${f(W / H * 0.5)}) translate(-0.62,-0.5)">
			<stop offset="0.45" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="${vignette}"/>
		</radialGradient>`;
}

/** Grounds (full-canvas backgrounds) */
export function ground(kind, c, W, H, seed = 3) {
	if (kind === 'wood') {
		const r = rng(seed);
		const plankH = H > 200 ? 58 : 46;
		let planks = '', scratches = '';
		for (let y = plankH * 0.6; y < H; y += plankH) planks += `<path d="M0,${f(y)} C${W * 0.3},${f(y + r() * 3 - 1.5)} ${W * 0.7},${f(y + r() * 3 - 1.5)} ${W},${f(y)}"/>`;
		for (let i = 0; i < 9; i++) {
			const x = r() * W * 0.7, y = r() * H, len = 30 + r() * 70, a = -0.7 + r() * 0.3;
			scratches += `<path d="M${f(x)},${f(y)} l${f(Math.cos(a) * len)},${f(Math.sin(a) * len)}"/>`;
		}
		return `
	<rect width="${W}" height="${H}" fill="${g(c.bg)}"/>
	<rect width="${W}" height="${H}" filter="url(#woodGrain)" opacity="0.22"/>
	<g fill="none" stroke="${g(c.bg - 0.06)}" stroke-width="1.6" opacity="0.35">${planks}</g>
	<g fill="none" stroke="${g(c.bg + 0.1)}" stroke-width="0.9" stroke-linecap="round" opacity="0.4">${scratches}</g>`;
	}
	if (kind === 'grid') {
		return `
	<rect width="${W}" height="${H}" fill="${g(c.bg)}"/>
	<rect width="${W}" height="${H}" filter="url(#grunge)" opacity="0.08"/>
	<g opacity="${c.gridOp ?? 0.35}">
		<pattern id="gridMinor" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M20 0H0V20" fill="none" stroke="${g(c.grid ?? c.bg + 0.08)}" stroke-width="0.8"/></pattern>
		<pattern id="gridMajor" width="100" height="100" patternUnits="userSpaceOnUse"><path d="M100 0H0V100" fill="none" stroke="${g(c.grid ?? c.bg + 0.08)}" stroke-width="1.4"/></pattern>
		<rect width="${W}" height="${H}" fill="url(#gridMinor)" opacity="0.5"/>
		<rect width="${W}" height="${H}" fill="url(#gridMajor)"/>
	</g>`;
	}
	// 'grunge' (default): flat surface with fine mottling
	return `
	<rect width="${W}" height="${H}" fill="${g(c.bg)}"/>
	<rect width="${W}" height="${H}" filter="url(#grunge)" opacity="0.1"/>`;
}

export function hazard(c, x, y, w, h, id = 'hz') {
	let s = '';
	for (let i = -h; i < w + h; i += 38) s += `<path d="M${x + i},${y + h} l${h},-${h} h20 l-${h},${h} Z"/>`;
	return `<clipPath id="${id}"><rect x="${x}" y="${y}" width="${w}" height="${h}"/></clipPath>
	<g clip-path="url(#${id})" fill="${g(c.hazard)}" opacity="${c.hazardOp ?? 0.55}">${s}</g>`;
}

export function barcode(c, x, y, h, seed = 7) {
	const r = rng(seed);
	let cx = x, bars = '';
	for (let i = 0; i < 16; i++) {
		const w = r() < 0.35 ? 2.4 : 1.2;
		bars += `<rect x="${f(cx)}" y="${y}" width="${w}" height="${h}"/>`;
		cx += w + 1.6 + (r() < 0.3 ? 2 : 0);
	}
	return `<g fill="${g(c.barcode ?? c.bg + 0.25)}" opacity="0.7">${bars}</g>`;
}

/** soft drop shadow of any markup (pass the silhouette paths) */
export const shadow = (c, tf, inner, blur = 'soft', dx = 8, dy = 12) =>
	`<g transform="translate(${dx},${dy}) ${tf}" opacity="${c.shadowOp ?? 0.55}" filter="url(#${blur})" fill="${g(c.shadow ?? 0.05)}" stroke="none">${inner}</g>`;

/**
 * Assemble one banner.
 * cat: category module; theme: 'dark'|'light'; wide: list (W) variant
 */
export function render(cat, theme, wide) {
	const c = { vig: theme === 'dark' ? 0.38 : 0.1, ...cat.levels[theme] };
	const { W, H } = wide ? WIDE : CARD;
	const scene = wide
		? `${ground(cat.ground ?? 'grunge', c, W, H, 5)}
		<g transform="translate(${WIDE.X},${WIDE.Y})">${cat.icon(c, theme)}</g>`
		: `${ground(cat.ground ?? 'grunge', c, W, H, 3)}
		${cat.card(c, theme)}`;
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
	<defs>
		${tintFilter(cat.ramp[theme])}
		${commonDefs(W, H, c.vig)}
		${cat.defs ? cat.defs(c, theme, wide) : ''}
	</defs>
	<g filter="url(#tint)">
		${scene}
		<rect width="${W}" height="${H}" filter="url(#grit)" opacity="0.08"/>
	</g>
	<rect width="${W}" height="${H}" fill="url(#vig)"/>
</svg>
`;
}
