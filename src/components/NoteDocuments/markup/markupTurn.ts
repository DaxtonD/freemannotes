import { markupsBounds, roundUnit, turnQuarter } from './markupGeometry';
import { isRailsMarkup, isRotatable, markupRotation, normalizeRotation, type Markup } from './markupTypes';
import { isWire, wireInfo } from './wires';

// The quarter turn: a tap of Space, or the tool bar's Rotate button. Boxes, text and symbols carry
// an angle and turn about their own centre (markupGeometry's turnQuarter). Everything else is made
// of points (a pen stroke, a line, an arrow, a polygon, a cloud), so its points go round instead,
// which is why Space used to turn symbols and nothing he'd drawn (his report, 2026-12-18).
//
// A selection of several turns as one piece, about the middle of the lot: each thing goes round
// and turns with it, the way a group does in any drawing program.

/** Things that stay upright: rails (a ladder doesn't lie on its side), stamps and comment pins. */
const staysUpright = (markup: Markup): boolean => markup.kind === 'stamp' || markup.kind === 'comment' || isRailsMarkup(markup);

/** Would a quarter turn do anything to this selection? (For showing the Rotate button.) */
export function canTurnQuarter(markups: readonly Markup[]): boolean {
	// A wire's ends are on terminals; turning it alone would only be undone by its anchors.
	return markups.some((markup) => !staysUpright(markup) && !isWire(markup));
}

/** (x, y) a quarter turn clockwise about (cx, cy). The page's y runs down, so clockwise is (-dy, dx). */
const turnPoint = (x: number, y: number, cx: number, cy: number): { x: number; y: number } => ({ x: roundUnit(cx - (y - cy)), y: roundUnit(cy + (x - cx)) });

function turnPoints(points: readonly number[], cx: number, cy: number): number[] {
	const turned: number[] = [];
	for (let index = 0; index + 1 < points.length; index += 2) {
		const point = turnPoint(points[index], points[index + 1], cx, cy);
		turned.push(point.x, point.y);
	}
	return turned;
}

/** A box carried round (cx, cy) without turning itself: its centre goes round, its shape doesn't. */
function carryBox<T extends { x: number; y: number; w: number; h: number }>(box: T, cx: number, cy: number): T {
	const centre = turnPoint(box.x + box.w / 2, box.y + box.h / 2, cx, cy);
	return { ...box, x: roundUnit(centre.x - box.w / 2), y: roundUnit(centre.y - box.h / 2) };
}

function turnAbout(markup: Markup, cx: number, cy: number): Markup {
	if (isRailsMarkup(markup)) return carryBox(markup, cx, cy);
	if (isRotatable(markup)) {
		return { ...carryBox(markup, cx, cy), rotation: normalizeRotation(markupRotation(markup) + 90) } as Markup;
	}
	switch (markup.kind) {
		case 'ink': {
			const points = turnPoints(markup.points, cx, cy);
			const info = wireInfo(markup);
			if (!info) return { ...markup, points };
			// A square wire that left sideways now leaves downwards. Its ends are routed again from what
			// they're attached to when it's saved (the symbols went round with it).
			const route = info.route === 'h' ? 'v' : info.route === 'v' ? 'h' : 'straight';
			return { ...markup, points, wire: { ...info, route } };
		}
		case 'cloud':
		case 'measure':
			return { ...markup, points: turnPoints(markup.points, cx, cy) };
		case 'line':
		case 'arrow':
		case 'move':
		case 'strut': {
			const from = turnPoint(markup.x1, markup.y1, cx, cy);
			const to = turnPoint(markup.x2, markup.y2, cx, cy);
			return { ...markup, x1: from.x, y1: from.y, x2: to.x, y2: to.y };
		}
		case 'callout': {
			// The words stay level; the box goes round and the pointer swings with it.
			const tip = turnPoint(markup.tipX, markup.tipY, cx, cy);
			return { ...carryBox(markup, cx, cy), tipX: tip.x, tipY: tip.y };
		}
		case 'stamp':
			return carryBox(markup, cx, cy);
		default:
			return markup;
	}
}

/**
 * The selection a quarter turn clockwise: one thing about its own centre, several about the middle
 * of them all. Empty when nothing in it can turn. Wires only go round with a group (their ends
 * belong to the symbols).
 */
export function turnSelectionQuarter(markups: readonly Markup[]): Markup[] {
	if (!canTurnQuarter(markups)) return [];
	if (markups.length === 1 && isRotatable(markups[0])) return [turnQuarter(markups[0])];
	const bounds = markupsBounds(markups);
	if (!bounds) return [];
	const cx = bounds.x + bounds.w / 2;
	const cy = bounds.y + bounds.h / 2;
	return markups.filter((markup) => markup.kind !== 'comment').map((markup) => turnAbout(markup, cx, cy));
}
