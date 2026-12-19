import type { SymbolDefinition, SymbolPart } from './markupSymbols';

// The Schematic group: North American (NEMA / ANSI) control and electronics symbols, for ladder
// diagrams and circuit sketches. Release 3 of drawings-on-markup-plan.md; his picks from the
// mockups (2026-12-15): a round relay coil, a pilot lamp with rays whose lens takes the fill colour,
// labels that stay upright, and numbering by prefix.
//
// The house style, so a row of them lines up as a rung:
// - drawn in a box 100 units wide, at 4 units of line;
// - a two-terminal symbol is 100 × 60 with its terminals at (0, 30) and (100, 30), on the rung;
// - `terminals` are where wires will attach (release 4), in box units; shown while selected;
// - `labelPrefix` numbers a new one through the drawing (CR1, CR2…); `labelGroup` marks what owns a
//   label (a coil) and `labelFrom` takes the label of the newest symbol in that group (its contacts).
//
// Text inside a symbol is plain ASCII or Latin-1 (+, -, ~, °), because the PDF export's standard
// fonts can't draw anything else. Ids are stored in markup: never rename or remove one.

const C = (cx: number, cy: number, r: number, fill = false): SymbolPart => ({ type: 'circle', cx, cy, r, fill });
const L = (x1: number, y1: number, x2: number, y2: number): SymbolPart => ({ type: 'line', x1, y1, x2, y2 });
const R = (x: number, y: number, w: number, h: number, rx = 0): SymbolPart => ({ type: 'rect', x, y, w, h, rx });
const G = (points: string, fill = false): SymbolPart => ({ type: 'polygon', points, fill });
const P = (d: string, fill = false): SymbolPart => ({ type: 'path', d, fill });
const T = (x: number, y: number, size: number, text: string): SymbolPart => ({ type: 'text', x, y, size, text });

type Terminal = readonly [number, number];
const RUNG: readonly Terminal[] = [[0, 30], [100, 30]];

type Extra = {
	h?: number;
	terminals?: readonly Terminal[];
	labelPrefix?: string;
	labelGroup?: string;
	labelFrom?: string;
	windings?: SymbolDefinition['windings'];
};

function S(id: string, tags: string, parts: SymbolPart[], extra: Extra = {}): SymbolDefinition {
	return {
		id,
		category: 'schematic',
		nameKey: `documents.symbol${id.charAt(0).toUpperCase()}${id.slice(1)}`,
		tags,
		w: 100,
		h: extra.h ?? 60,
		stroke: 4,
		parts,
		terminals: extra.terminals ?? RUNG,
		...(extra.labelPrefix ? { labelPrefix: extra.labelPrefix } : {}),
		...(extra.labelGroup ? { labelGroup: extra.labelGroup } : {}),
		...(extra.labelFrom ? { labelFrom: extra.labelFrom } : {}),
		...(extra.windings ? { windings: extra.windings } : {}),
	};
}

// ── Shared pieces ──

/** The rung's two leads, from each edge in to x = a and x = b. */
const leads = (a: number, b: number, y = 30): SymbolPart[] => [L(0, y, a, y), L(b, y, 100, y)];
const coil = (): SymbolPart[] => [...leads(34, 66), C(50, 30, 16)];
const contact = (closed: boolean): SymbolPart[] => [...leads(42, 58), L(42, 12, 42, 48), L(58, 12, 58, 48), ...(closed ? [L(32, 50, 68, 10)] : [])];
/**
 * A timer contact, the way his reference draws them: a blade between two contact dots, hanging
 * below for normally open and resting on the right-hand contact for normally closed, with a stem
 * under it ending in an arrow. Arrow up (a ∧) is on-delay, arrow down (a V) is off-delay.
 */
function timerContact(closed: boolean, onDelay: boolean): SymbolPart[] {
	const blade = closed ? L(34, 30, 74, 25) : L(34, 30, 60, 46);
	const top = closed ? 28.25 : 38.6;
	const arrow = onDelay
		? [L(48, top, 48, 50), L(48, 50, 42, 58), L(48, 50, 54, 58)]
		: [L(48, top, 48, 58), L(42, 50, 48, 58), L(54, 50, 48, 58)];
	return [L(0, 30, 34, 30), L(66, 30, 100, 30), C(34, 30, 3.5, true), C(66, 30, 3.5, true), blade, ...arrow];
}
const pushButton = (closed: boolean): SymbolPart[] => [
	...leads(30, 70), C(34, 30, 4), C(66, 30, 4),
	closed ? L(24, 38, 76, 38) : L(24, 18, 76, 18),
	L(50, closed ? 38 : 18, 50, 2), L(42, 2, 58, 2),
];
/** A switch pole: dots at x 34 and 66 on line y, blade up towards the right one. */
const spstPole = (y: number): SymbolPart[] => [L(0, y, 34, y), L(66, y, 100, y), C(34, y, 3.5, true), C(66, y, 3.5, true), L(34, y, 62, y - 16)];
const spdtPole = (y: number, gap: number): SymbolPart[] => [
	L(0, y, 34, y), C(34, y, 3.5, true),
	C(66, y - gap, 3.5, true), C(66, y + gap, 3.5, true),
	L(66, y - gap, 100, y - gap), L(66, y + gap, 100, y + gap),
	L(34, y, 63, y - gap + 2),
];
/** Dashes for a mechanical link between poles, at x, from y1 down to y2. */
function linkDashes(x: number, y1: number, y2: number, dash = 5, gap = 5): SymbolPart[] {
	const parts: SymbolPart[] = [];
	for (let y = y1; y < y2; y += dash + gap) parts.push(L(x, y, x, Math.min(y2, y + dash)));
	return parts;
}
const zigzag = (y = 30): SymbolPart => P(`M0 ${y} L26 ${y} L30 ${y - 10} L38 ${y + 10} L46 ${y - 10} L54 ${y + 10} L62 ${y - 10} L70 ${y + 10} L74 ${y} L100 ${y}`);
const diode = (): SymbolPart[] => [...leads(38, 62), G('38,16 38,44 61,30', true), L(62, 16, 62, 44)];
/** Open terminal circles at x 30 and 70 on the rung line, with their leads: process and limit switches. */
const openContacts = (): SymbolPart[] => [...leads(25, 75), C(30, 30, 5), C(70, 30, 5)];
/**
 * A process switch (pressure, float, temperature), as his thermostat reference draws it: the
 * blade hangs below the right-hand circle when normally open, and rests across the top of it when
 * normally closed. The actuator hangs from the blade on a stem at x 48, its top at `y`.
 */
function processSwitch(closed: boolean, actuator: (y: number) => SymbolPart[]): SymbolPart[] {
	const blade = closed ? L(34, 27, 76, 23.5) : L(35, 31, 80, 48);
	const y = closed ? 25.8 : 35.9;
	return [...openContacts(), blade, ...actuator(y)];
}
const PRESSURE = (y: number): SymbolPart[] => [L(48, y, 48, 48), L(38, 48, 58, 48), P('M38 48 A10 10 0 0 0 58 48')];
const FLOAT = (y: number): SymbolPart[] => [L(48, y, 48, 48), C(48, 56, 8)];
/** A thermostat's bulb, the squared S under the blade in his reference. */
const TEMPERATURE = (y: number): SymbolPart[] => [P(`M48 ${y} V42 H58 V49 H48 V56 H58`)];
/**
 * A limit switch, from his reference: the blade with a wedge (its cam) on it. Normally open, the
 * blade hangs below the right-hand circle and the wedge hangs under it; held closed, the blade
 * touches the circle from below. Normally closed, the blade crosses the top of the circle with the
 * wedge under it; held open, it's lifted clear.
 */
function limitSwitch(kind: 'no' | 'noHeldClosed' | 'nc' | 'ncHeldOpen'): SymbolPart[] {
	switch (kind) {
		case 'no':
			return [...openContacts(), L(35, 31, 80, 48), L(35, 32, 60, 52), L(60, 52, 60, 40.4)];
		case 'noHeldClosed':
			return [...openContacts(), L(34, 32, 80, 36), L(35, 34, 58, 46), L(58, 46, 58, 34)];
		case 'nc':
			return [...openContacts(), L(35, 29, 82, 22), L(35, 33, 58, 33), L(58, 33, 58, 25.6)];
		case 'ncHeldOpen':
		default:
			return [...openContacts(), L(35, 28, 82, 14), L(35, 33, 58, 33), L(58, 33, 58, 21.1)];
	}
}
const breakerPole = (y: number): SymbolPart[] => [...leads(30, 70, y), C(34, y, 4), C(66, y, 4), P(`M28 ${y - 8} Q50 ${y - 28} 72 ${y - 8}`)];
const twoInputs = (to: number): SymbolPart[] => [L(0, 18, to, 18), L(0, 42, to, 42)];
const GATE_TERMINALS: readonly Terminal[] = [[0, 18], [0, 42], [100, 30]];
const AND_BODY = P('M24 6 L50 6 A24 24 0 0 1 50 54 L24 54 Z');
const OR_BODY = P('M20 6 Q40 6 56 14 Q70 22 78 30 Q70 38 56 46 Q40 54 20 54 Q30 30 20 6 Z');
/** Six short rays round a pilot lamp's lens, leaving the rung's leads clear. */
const LAMP_RAYS = [L(50, 12, 50, 5), L(50, 48, 50, 55), L(62.7, 17.3, 67.7, 12.3), L(37.3, 17.3, 32.3, 12.3), L(37.3, 42.7, 32.3, 47.7), L(62.7, 42.7, 67.7, 47.7)];
const mosfet = (nChannel: boolean): SymbolPart[] => [
	L(0, 70, 30, 70), L(30, 30, 30, 70),
	L(40, 26, 40, 38), L(40, 44, 40, 56), L(40, 62, 40, 74),
	P('M40 32 L70 32 L70 0'), P('M40 68 L70 68 L70 100'), P('M40 50 L70 50 L70 68'),
	G(nChannel ? '42,50 52,45 52,55' : '60,50 50,45 50,55', true),
];
const bjt = (npn: boolean): SymbolPart[] => [
	C(55, 50, 32), L(0, 50, 38, 50), L(38, 30, 38, 70),
	P('M38 42 L70 22 L70 0'), P('M38 58 L70 78 L70 100'),
	G(npn ? '63.6,74 52.5,72.9 57.8,64.5' : '47.6,64 53.4,73.5 58.7,65.1', true),
];

export const SCHEMATIC_SYMBOLS: readonly SymbolDefinition[] = [
	// ── Coils and their contacts ──
	S('schCoil', 'coil relay control cr', coil(), { labelPrefix: 'CR', labelGroup: 'coil' }),
	S('schContactorCoil', 'coil contactor motor starter m', coil(), { labelPrefix: 'M', labelGroup: 'coil' }),
	S('schTimerCoil', 'coil timer relay delay tr td', [...coil(), L(50, 30, 50, 20), L(50, 30, 57, 34)], { labelPrefix: 'TR', labelGroup: 'timer' }),
	S('schContactNo', 'contact normally open no relay auxiliary', contact(false), { labelFrom: 'coil' }),
	S('schContactNc', 'contact normally closed nc relay auxiliary', contact(true), { labelFrom: 'coil' }),
	S('schTimerNoOnDelay', 'timer contact on delay notc normally open timed closed', timerContact(false, true), { labelFrom: 'timer' }),
	S('schTimerNcOnDelay', 'timer contact on delay ncto normally closed timed open', timerContact(true, true), { labelFrom: 'timer' }),
	S('schTimerNoOffDelay', 'timer contact off delay noto normally open timed open', timerContact(false, false), { labelFrom: 'timer' }),
	S('schTimerNcOffDelay', 'timer contact off delay nctc normally closed timed closed', timerContact(true, false), { labelFrom: 'timer' }),
	S('schContactor3', 'contactor main contacts three pole power motor starter', [
		...[20, 60, 100].flatMap((y) => [...leads(42, 58, y), L(42, y - 14, 42, y + 14), L(58, y - 14, 58, y + 14)]),
		...linkDashes(50, 36, 46, 3, 4), ...linkDashes(50, 76, 86, 3, 4),
	], { h: 120, terminals: [[0, 20], [100, 20], [0, 60], [100, 60], [0, 100], [100, 100]], labelFrom: 'coil' }),
	S('schOverloadHeater', 'overload ol thermal heater element', [L(0, 30, 32, 30), P('M32 30 L40 30 L40 14 L60 14 L60 30 L68 30'), L(68, 30, 100, 30)], { labelPrefix: 'OL', labelGroup: 'overload' }),
	S('schOverloadContact', 'overload ol contact normally closed trip', contact(true), { labelFrom: 'overload' }),

	// ── Switches and push buttons ──
	S('schPbNo', 'push button pushbutton start normally open momentary', pushButton(false), { labelPrefix: 'PB' }),
	S('schPbNc', 'push button pushbutton stop normally closed momentary', pushButton(true), { labelPrefix: 'PB' }),
	S('schSpst', 'switch spst single pole single throw toggle', spstPole(30), { labelPrefix: 'S' }),
	S('schSpdt', 'switch spdt single pole double throw changeover', spdtPole(30, 16), { terminals: [[0, 30], [100, 14], [100, 46]], labelPrefix: 'S' }),
	S('schDpst', 'switch dpst double pole single throw', [...spstPole(20), ...spstPole(60), ...linkDashes(48, 16, 50)], { h: 80, terminals: [[0, 20], [100, 20], [0, 60], [100, 60]], labelPrefix: 'S' }),
	S('schDpdt', 'switch dpdt double pole double throw', [...spdtPole(22, 12), ...spdtPole(66, 12), ...linkDashes(48, 20, 56)], { h: 88, terminals: [[0, 22], [100, 10], [100, 34], [0, 66], [100, 54], [100, 78]], labelPrefix: 'S' }),
	S('schHoa', 'selector switch hand off auto hoa three position', [
		L(0, 36, 30, 36), C(30, 36, 3.5, true),
		C(70, 12, 3.5, true), C(70, 36, 3.5, true), C(70, 60, 3.5, true),
		L(70, 12, 100, 12), L(70, 60, 100, 60),
		L(30, 36, 56, 36), G('64,36 55,31 55,41', true),
		T(86, 2, 12, 'H'), T(86, 36, 12, 'O'), T(86, 50, 12, 'A'),
	], { h: 72, terminals: [[0, 36], [100, 12], [100, 60]], labelPrefix: 'SS' }),
	S('schPressureNo', 'pressure switch normally open ps', processSwitch(false, PRESSURE), { h: 70, labelPrefix: 'PS' }),
	S('schPressureNc', 'pressure switch normally closed ps', processSwitch(true, PRESSURE), { h: 70, labelPrefix: 'PS' }),
	S('schFloatNo', 'float switch level normally open fs', processSwitch(false, FLOAT), { h: 70, labelPrefix: 'FS' }),
	S('schFloatNc', 'float switch level normally closed fs', processSwitch(true, FLOAT), { h: 70, labelPrefix: 'FS' }),
	S('schLimitNo', 'limit switch normally open ls', limitSwitch('no'), { labelPrefix: 'LS' }),
	S('schLimitNc', 'limit switch normally closed ls', limitSwitch('nc'), { labelPrefix: 'LS' }),
	S('schLimitNoHeldClosed', 'limit switch normally open held closed ls', limitSwitch('noHeldClosed'), { labelPrefix: 'LS' }),
	S('schLimitNcHeldOpen', 'limit switch normally closed held open ls', limitSwitch('ncHeldOpen'), { labelPrefix: 'LS' }),
	S('schTempNo', 'thermostat temperature switch normally open ts', processSwitch(false, TEMPERATURE), { h: 64, labelPrefix: 'TS' }),
	S('schTempNc', 'thermostat temperature switch normally closed ts', processSwitch(true, TEMPERATURE), { h: 64, labelPrefix: 'TS' }),

	// ── Protection, power and loads ──
	S('schFuse', 'fuse', [L(0, 30, 100, 30), R(30, 20, 40, 20, 2)], { labelPrefix: 'F' }),
	S('schBreaker1', 'circuit breaker one pole 1p single cb', breakerPole(30), { labelPrefix: 'CB' }),
	S('schBreaker2', 'circuit breaker two pole 2p double cb', [...breakerPole(30), ...breakerPole(70), ...linkDashes(50, 14, 50)], { h: 80, terminals: [[0, 30], [100, 30], [0, 70], [100, 70]], labelPrefix: 'CB' }),
	S('schBreaker3', 'circuit breaker three pole 3p cb', [...breakerPole(30), ...breakerPole(70), ...breakerPole(110), ...linkDashes(50, 14, 90)], { h: 120, terminals: [[0, 30], [100, 30], [0, 70], [100, 70], [0, 110], [100, 110]], labelPrefix: 'CB' }),
	S('schTransformer', 'transformer control power xfmr', [
		L(0, 10, 30, 10), L(30, 10, 30, 14), L(0, 90, 30, 90), L(30, 86, 30, 90),
		P('M30 14 A9 9 0 0 1 30 32 A9 9 0 0 1 30 50 A9 9 0 0 1 30 68 A9 9 0 0 1 30 86'),
		L(70, 10, 100, 10), L(70, 10, 70, 14), L(70, 90, 100, 90), L(70, 86, 70, 90),
		P('M70 14 A9 9 0 0 0 70 32 A9 9 0 0 0 70 50 A9 9 0 0 0 70 68 A9 9 0 0 0 70 86'),
		L(46, 12, 46, 88), L(54, 12, 54, 88),
		// Marked the way the nameplate is: H for the line side, X for the control side.
		T(11, 24, 13, 'H1'), T(11, 76, 13, 'H2'), T(89, 24, 13, 'X1'), T(89, 76, 13, 'X2'),
	], { h: 100, terminals: [[0, 10], [0, 90], [100, 10], [100, 90]], labelPrefix: 'T', windings: { primary: [0, 1], secondary: [2, 3] } }),
	S('schMotor1', 'motor single phase', [...leads(30, 70), C(50, 30, 20), T(50, 30, 20, 'M')], { labelPrefix: 'MTR' }),
	S('schMotor3', 'motor three phase 3 phase', [L(30, 0, 30, 45.4), L(50, 0, 50, 36), L(70, 0, 70, 45.4), C(50, 62, 26), T(50, 56, 22, 'M'), T(50, 76, 13, '3~')], { h: 90, terminals: [[30, 0], [50, 0], [70, 0]], labelPrefix: 'MTR' }),
	S('schPilotLamp', 'pilot light lamp indicator', [...leads(36, 64), { type: 'circle', cx: 50, cy: 30, r: 14, body: true }, ...LAMP_RAYS], { labelPrefix: 'PL' }),
	S('schBuzzer', 'buzzer horn alarm', [L(0, 30, 32, 30), P('M32 30 A18 18 0 0 1 68 30 Z'), L(68, 30, 100, 30)], { labelPrefix: 'BZ' }),
	S('schSpeaker', 'speaker loudspeaker', [L(0, 24, 30, 24), L(0, 36, 30, 36), R(30, 20, 12, 20), P('M42 20 L60 6 L60 54 L42 40')], { terminals: [[0, 24], [0, 36]], labelPrefix: 'SPK' }),
	S('schAcSource', 'ac supply source power alternating', [...leads(32, 68), C(50, 30, 18), P('M38 30 Q44 18 50 30 Q56 42 62 30')]),
	S('schDcSource', 'dc supply battery source power direct', [...leads(44, 56), L(44, 10, 44, 50), L(56, 20, 56, 40), T(34, 12, 14, '+')]),
	S('schGround', 'ground earth', [L(50, 0, 50, 24), L(26, 24, 74, 24), L(34, 33, 66, 33), L(42, 42, 58, 42)], { h: 50, terminals: [[50, 0]] }),
	S('schTerminalBlock', 'terminal block tb strip', [L(0, 20, 36, 20), R(36, 8, 28, 24, 2), C(50, 20, 6), L(64, 20, 100, 20)], { h: 40, terminals: [[0, 20], [100, 20]], labelPrefix: 'TB' }),

	// ── Electronics ──
	S('schLed', 'led light emitting diode indicator', [
		...leads(40, 61), G('40,18 40,42 60,30', true), L(61, 17, 61, 43),
		L(50, 15, 56.5, 6.9), L(60, 19, 66.5, 10.9), G('60,3 58.3,10.7 52.9,6.3', true), G('70,7 68.3,14.7 62.9,10.3', true),
	], { labelPrefix: 'LED' }),
	S('schDiode', 'diode rectifier', diode(), { labelPrefix: 'D' }),
	S('schZener', 'zener diode regulator', [...leads(38, 62), G('38,16 38,44 61,30', true), P('M56 12 L62 16 L62 44 L68 48')], { labelPrefix: 'D' }),
	S('schScr', 'scr thyristor silicon controlled rectifier', [...diode(), P('M58 36 L70 48 L70 60')], { terminals: [[0, 30], [100, 30], [70, 60]], labelPrefix: 'SCR' }),
	S('schBridge', 'bridge rectifier full wave', [
		L(50, 0, 50, 6), L(94, 50, 100, 50), L(50, 94, 50, 100), L(0, 50, 6, 50), G('50,6 94,50 50,94 6,50'),
		G('28.7,40 16,27.3 33.7,22.3', true), L(40, 28.7, 27.3, 16),
		G('60,28.7 72.7,16 77.7,33.7', true), L(71.3, 40, 84, 27.3),
		G('16,72.7 28.7,60 33.7,77.7', true), L(27.3, 84, 40, 71.3),
		G('72.7,84 60,71.3 77.7,66.3', true), L(84, 72.7, 71.3, 60),
		T(90, 30, 14, '+'), T(10, 30, 14, '-'), T(64, 12, 14, '~'), T(64, 90, 14, '~'),
	], { h: 100, terminals: [[50, 0], [100, 50], [50, 100], [0, 50]], labelPrefix: 'BR' }),
	S('schResistor', 'resistor', [zigzag()], { labelPrefix: 'R' }),
	S('schPotentiometer', 'potentiometer pot variable resistor wiper', [zigzag(), L(50, 0, 50, 12), G('50,19 45,10 55,10', true)], { terminals: [[0, 30], [100, 30], [50, 0]], labelPrefix: 'POT' }),
	S('schThermistorNtc', 'thermistor ntc negative temperature coefficient', [zigzag(), L(30, 52, 70, 8), L(22, 52, 30, 52), T(86, 52, 12, '-t°')], { labelPrefix: 'TH' }),
	S('schThermistorPtc', 'thermistor ptc positive temperature coefficient', [zigzag(), L(30, 52, 70, 8), L(22, 52, 30, 52), T(86, 52, 12, '+t°')], { labelPrefix: 'TH' }),
	S('schPhotocell', 'photocell photoresistor ldr light sensor', [
		zigzag(), L(18, 2, 29, 11), L(30, 2, 41, 11), G('34,15.3 26.4,13.5 30.8,8.1', true), G('46,15.3 38.4,13.5 42.8,8.1', true),
	], { labelPrefix: 'PC' }),
	S('schCapacitor', 'capacitor', [...leads(44, 56), L(44, 12, 44, 48), L(56, 12, 56, 48)], { labelPrefix: 'C' }),
	S('schCapacitorPolarized', 'capacitor polarized electrolytic', [L(0, 30, 44, 30), L(44, 12, 44, 48), P('M62 12 Q50 30 62 48'), L(56, 30, 100, 30), L(28, 14, 36, 14), L(32, 10, 32, 18)], { labelPrefix: 'C' }),
	S('schInductor', 'inductor coil choke', [...leads(22, 78), P('M22 30 A7 7 0 0 1 36 30 A7 7 0 0 1 50 30 A7 7 0 0 1 64 30 A7 7 0 0 1 78 30')], { labelPrefix: 'L' }),
	S('schNpn', 'transistor npn bjt bipolar', bjt(true), { h: 100, terminals: [[0, 50], [70, 0], [70, 100]], labelPrefix: 'Q' }),
	S('schPnp', 'transistor pnp bjt bipolar', bjt(false), { h: 100, terminals: [[0, 50], [70, 0], [70, 100]], labelPrefix: 'Q' }),
	S('schMosfetN', 'mosfet n channel fet transistor', mosfet(true), { h: 100, terminals: [[0, 70], [70, 0], [70, 100]], labelPrefix: 'Q' }),
	S('schMosfetP', 'mosfet p channel fet transistor', mosfet(false), { h: 100, terminals: [[0, 70], [70, 0], [70, 100]], labelPrefix: 'Q' }),
	S('schOpAmp', 'op amp operational amplifier comparator', [
		G('24,6 24,94 88,50'), L(0, 28, 24, 28), L(0, 72, 24, 72), L(88, 50, 100, 50), T(34, 28, 16, '-'), T(34, 72, 16, '+'),
	], { h: 100, terminals: [[0, 28], [0, 72], [100, 50]], labelPrefix: 'U' }),

	// ── Logic gates ──
	S('schAnd', 'logic gate and', [...twoInputs(24), AND_BODY, L(74, 30, 100, 30)], { terminals: GATE_TERMINALS, labelPrefix: 'U' }),
	S('schNand', 'logic gate nand', [...twoInputs(24), AND_BODY, C(79, 30, 5), L(84, 30, 100, 30)], { terminals: GATE_TERMINALS, labelPrefix: 'U' }),
	S('schOr', 'logic gate or', [...twoInputs(24), OR_BODY, L(78, 30, 100, 30)], { terminals: GATE_TERMINALS, labelPrefix: 'U' }),
	S('schNor', 'logic gate nor', [...twoInputs(24), OR_BODY, C(83, 30, 5), L(88, 30, 100, 30)], { terminals: GATE_TERMINALS, labelPrefix: 'U' }),
	S('schXor', 'logic gate xor exclusive or', [
		...twoInputs(22), P('M26 6 Q46 6 62 14 Q76 22 84 30 Q76 38 62 46 Q46 54 26 54 Q36 30 26 6 Z'), P('M18 6 Q28 30 18 54'), L(84, 30, 100, 30),
	], { terminals: GATE_TERMINALS, labelPrefix: 'U' }),
	S('schNot', 'logic gate not inverter', [L(0, 30, 24, 30), G('24,8 24,52 70,30'), C(75, 30, 5), L(80, 30, 100, 30)], { labelPrefix: 'U' }),
];
