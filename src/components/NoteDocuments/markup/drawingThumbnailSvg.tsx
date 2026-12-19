import React from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type * as Y from 'yjs';
import { readDrawingBackgroundColorFromMetadata } from '../../../core/drawingBackground';
import { MarkupLabels, MarkupShape, turnTransform } from './MarkupLayer';
import { markupsBounds } from './markupGeometry';
import { buildSheets, isBlankPage, type BlankPage } from './markupSheets';
import { drawingBlankPages, drawingMarkups } from './drawingPages';
import { compareMarkupStack, type Markup, type TextMarkup } from './markupTypes';

// A drawing note's card thumbnail: what's drawn on its first page, cropped to the drawing (not the
// whole sheet), on the page's colour. Loaded lazily by core/drawingThumbnails.ts, so the note grid doesn't
// carry the markup renderer until a drawing card actually needs a picture.
//
// The shapes are the page's own (MarkupShape), so a thumbnail always looks like the drawing. Text
// is HTML on the page (it wraps), and HTML can't go in an SVG picture, so it's drawn here as SVG
// text, wrapped by an estimate of the font's width. Close enough at thumbnail size.

/** The longest side of the picture, in pixels: the same as the Excalidraw thumbnails were. */
const THUMBNAIL_MAX_PX = 720;
/** Room round the drawing, as a share of its longest side, and at least this many page units. */
const PADDING_SHARE = 0.06;
const MIN_PADDING_UNITS = 12;
/** A lone dot or a short line still gets a sensible frame rather than a picture of one stroke filling the card. */
const MIN_VIEW_UNITS = 160;
/** Bold system font, average glyph width as a share of the font size. */
const AVERAGE_GLYPH_WIDTH = 0.56;
/** Markup.module.css .textItem: line height and padding (page units). */
const TEXT_LINE_HEIGHT = 1.25;
const TEXT_PADDING_UNITS = 3;
const MARKUP_FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif";

const isHighlight = (item: Markup): boolean => item.kind === 'ink' && Boolean(item.highlighter);

/** The page a thumbnail shows: the first in reading order. */
export function drawingThumbnailPage(doc: Y.Doc): number {
	const stored = Array.from(doc.getMap<BlankPage>('blankPages').values()).filter(isBlankPage);
	return buildSheets([], drawingBlankPages(stored))[0].page;
}

/** Wraps like the page's text boxes (pre-wrap; a word too long for a line breaks anywhere), by estimate. */
function wrapLines(text: string, fontSize: number, width: number): string[] {
	const perLine = Math.max(1, Math.floor(Math.max(1, width - TEXT_PADDING_UNITS * 2) / (fontSize * AVERAGE_GLYPH_WIDTH)));
	const lines: string[] = [];
	for (const paragraph of text.split('\n')) {
		let line = '';
		for (const word of paragraph.split(/(\s+)/)) {
			if ((line + word).length <= perLine) {
				line += word;
				continue;
			}
			if (line.trim()) lines.push(line.trimEnd());
			let rest = word.trimStart();
			while (rest.length > perLine) {
				lines.push(rest.slice(0, perLine));
				rest = rest.slice(perLine);
			}
			line = rest;
		}
		lines.push(line.trimEnd());
	}
	return lines;
}

function ThumbnailText(props: { markup: TextMarkup }): React.JSX.Element {
	const { markup } = props;
	const lines = wrapLines(markup.text, markup.fontSize, markup.w);
	const lineHeight = markup.fontSize * TEXT_LINE_HEIGHT;
	const x = markup.x + TEXT_PADDING_UNITS;
	// First baseline: the top padding plus most of a line (the font's ascent sits about 0.8em down).
	const top = markup.y + TEXT_PADDING_UNITS + (lineHeight - markup.fontSize) / 2 + markup.fontSize * 0.8;
	return (
		<g transform={turnTransform(markup)}>
			{markup.background !== false ? (
				<rect x={markup.x} y={markup.y} width={markup.w} height={Math.max(markup.h, lines.length * lineHeight + TEXT_PADDING_UNITS * 2)} rx={2} fill="#ffffff" />
			) : null}
			<text x={x} y={top} fill={markup.color} fontSize={markup.fontSize} fontWeight={600} fontFamily={MARKUP_FONT}>
				{lines.map((line, index) => (
					<tspan key={index} x={x} dy={index === 0 ? 0 : lineHeight}>{line || ' '}</tspan>
				))}
			</text>
		</g>
	);
}

/** The thumbnail as an SVG document, or null when the first page has nothing on it. */
export function drawingThumbnailSvg(doc: Y.Doc): string | null {
	const page = drawingThumbnailPage(doc);
	const items = drawingMarkups(doc)
		.filter((item) => item.page === page && item.kind !== 'comment')
		.sort(compareMarkupStack);
	const bounds = markupsBounds(items);
	if (!bounds || items.length === 0) return null;
	const padding = Math.max(MIN_PADDING_UNITS, Math.max(bounds.w, bounds.h) * PADDING_SHARE);
	const width = Math.max(MIN_VIEW_UNITS, bounds.w + padding * 2);
	const height = Math.max(MIN_VIEW_UNITS * 0.6, bounds.h + padding * 2);
	const left = bounds.x + bounds.w / 2 - width / 2;
	const top = bounds.y + bounds.h / 2 - height / 2;
	const highlights = items.filter(isHighlight);
	const paper = readDrawingBackgroundColorFromMetadata(doc.getMap('metadata'));
	const shapes = items.filter((item) => !isHighlight(item) && item.kind !== 'text');
	const texts = items.filter((item): item is TextMarkup => item.kind === 'text');
	const picture = (
		<svg xmlns="http://www.w3.org/2000/svg" viewBox={`${left} ${top} ${width} ${height}`} width={width} height={height}>
			<rect x={left} y={top} width={width} height={height} fill={paper} />
			{/* Highlighter under everything else, multiplied like it is on the page. */}
			{highlights.length > 0 ? (
				<g style={{ mixBlendMode: 'multiply' }}>
					{highlights.map((item) => <MarkupShape key={item.id} markup={item} />)}
				</g>
			) : null}
			{shapes.map((item) => <MarkupShape key={item.id} markup={item} />)}
			<MarkupLabels items={items} paper={paper} />
			{texts.map((item) => <ThumbnailText key={item.id} markup={item} />)}
		</svg>
	);
	const container = document.createElement('div');
	const root = createRoot(container);
	try {
		flushSync(() => root.render(picture));
		return container.innerHTML || null;
	} finally {
		root.unmount();
	}
}

function svgDataUrl(svg: string): string {
	return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * The thumbnail as a PNG data URL, at most THUMBNAIL_MAX_PX on its longest side, or null when there's
 * nothing drawn on the first page. A PNG rather than the SVG itself: a busy drawing's SVG grows
 * with every stroke, and thumbnails are kept on the device (some in localStorage); a PNG this size
 * doesn't. Falls back to the SVG if the browser won't draw it to a canvas.
 */
export async function renderDrawingThumbnailDataUrl(doc: Y.Doc): Promise<string | null> {
	const svg = drawingThumbnailSvg(doc);
	if (!svg) return null;
	const url = svgDataUrl(svg);
	try {
		const image = new Image();
		image.decoding = 'async';
		await new Promise<void>((resolve, reject) => {
			image.onload = () => resolve();
			image.onerror = () => reject(new Error('thumbnail svg did not load'));
			image.src = url;
		});
		const natural = { width: image.naturalWidth || image.width, height: image.naturalHeight || image.height };
		if (!natural.width || !natural.height) return url;
		const scale = THUMBNAIL_MAX_PX / Math.max(natural.width, natural.height);
		const canvas = document.createElement('canvas');
		canvas.width = Math.max(1, Math.round(natural.width * scale));
		canvas.height = Math.max(1, Math.round(natural.height * scale));
		const context = canvas.getContext('2d');
		if (!context) return url;
		context.drawImage(image, 0, 0, canvas.width, canvas.height);
		const png = canvas.toDataURL('image/png');
		canvas.width = 0;
		canvas.height = 0;
		return png;
	} catch {
		return url;
	}
}
