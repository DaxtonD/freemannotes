import React from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { PdfPageRenderer, PdfRenderTask } from '../pdfPageRenderer';
import type { SheetOverlay } from './markupOverlays';
import styles from './Markup.module.css';

// Other pages of the same PDF drawn over a sheet, see-through (markupOverlays.ts).
//
// Each overlay is its own canvas: the source page drawn by pdf.js at the size it appears on screen,
// optionally tinted, then placed with the overlay's matrix as a CSS transform and multiplied onto
// the sheet. Multiply is what makes it read like tracing paper: white paper does nothing, and lines
// darken whatever they cross instead of covering it. Moving or turning an overlay is only a new
// transform; its picture is drawn again only when the zoom or its scale changes.

/** `sourceSize`: the overlay page's size in its own units, known before it's drawn so it has a box to queue on. */
export type VisibleOverlay = { overlay: SheetOverlay; opacity: number; sourceSize: { width: number; height: number } };

type SheetOverlayLayerProps = {
	pdf: PDFDocumentProxy;
	overlays: readonly VisibleOverlay[];
	/** On-screen width of the sheet, and its width in page units. */
	cssWidth: number;
	pageWidth: number;
	shouldRender: boolean;
	renderer: PdfPageRenderer;
};

export function SheetOverlayLayer(props: SheetOverlayLayerProps): React.JSX.Element | null {
	if (props.overlays.length === 0) return null;
	return (
		<div className={styles.overlayLayer} aria-hidden="true">
			{props.overlays.map(({ overlay, opacity, sourceSize }) => (
				<OverlayCanvas
					key={overlay.id}
					pdf={props.pdf}
					overlay={overlay}
					opacity={opacity}
					sourceSize={sourceSize}
					cssWidth={props.cssWidth}
					pageWidth={props.pageWidth}
					shouldRender={props.shouldRender}
					renderer={props.renderer}
				/>
			))}
		</div>
	);
}

type OverlayCanvasProps = Omit<SheetOverlayLayerProps, 'overlays'> & VisibleOverlay;

function OverlayCanvas(props: OverlayCanvasProps): React.JSX.Element {
	const { pdf, overlay, cssWidth, pageWidth, shouldRender, renderer } = props;
	const holderRef = React.useRef<HTMLDivElement | null>(null);
	const pxPerUnit = pageWidth > 0 ? cssWidth / pageWidth : 1;
	const [a, b, c, d, e, f] = overlay.matrix;
	// How big the overlay's own units come out on screen. Rounded so a nudge or a small turn doesn't
	// redraw the picture; only a real change of scale (or zoom) does.
	const onScreenScale = Math.round(pxPerUnit * Math.sqrt(Math.abs(a * d - b * c)) * 100) / 100;

	React.useEffect(() => {
		const holder = holderRef.current;
		if (!holder || !shouldRender || onScreenScale <= 0) return undefined;
		let cancelled = false;
		let task: PdfRenderTask | null = null;
		let pending: HTMLCanvasElement | null = null;
		const unschedule = renderer.schedule({
			host: holder,
			kind: 'page',
			run: async (attach) => {
				try {
					const page = await pdf.getPage(overlay.sourcePage);
					if (cancelled) return;
					const base = page.getViewport({ scale: 1 });
					const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
					let scale = onScreenScale * pixelRatio;
					const pixels = base.width * scale * base.height * scale;
					if (pixels > renderer.maxCanvasPixels) scale *= Math.sqrt(renderer.maxCanvasPixels / pixels);
					const viewport = page.getViewport({ scale });
					pending = document.createElement('canvas');
					pending.width = Math.floor(viewport.width);
					pending.height = Math.floor(viewport.height);
					task = page.render({ canvas: pending, viewport });
					attach(task, pending.width * pending.height);
					await task.promise;
					if (cancelled) return;
					if (overlay.tint) {
						// Screen with the tint: black lines take the tint's colour, white paper stays white.
						const context = pending.getContext('2d');
						if (context) {
							context.globalCompositeOperation = 'screen';
							context.fillStyle = overlay.tint;
							context.fillRect(0, 0, pending.width, pending.height);
						}
					}
					pending.className = styles.overlayCanvas;
					holder.replaceChildren(pending);
					pending = null;
				} catch (error) {
					if ((error as { name?: string } | null)?.name === 'RenderingCancelledException') return;
					console.error(`[pdf-viewer] failed to draw overlay of page ${overlay.sourcePage}`, error);
				}
			},
		});
		return () => {
			cancelled = true;
			unschedule();
			task?.cancel();
			if (pending) {
				pending.width = 0;
				pending.height = 0;
			}
		};
	}, [onScreenScale, overlay.sourcePage, overlay.tint, pdf, renderer, shouldRender]);

	React.useEffect(() => () => {
		// Give the bitmap back straight away rather than whenever the garbage collector gets to it.
		for (const canvas of Array.from(holderRef.current?.querySelectorAll('canvas') ?? [])) {
			canvas.width = 0;
			canvas.height = 0;
		}
	}, []);

	return (
		<div
			ref={holderRef}
			className={styles.overlayHolder}
			data-overlay-id={overlay.id}
			style={{
				// The source page at sheet scale, then the overlay's own placement on top of that.
				width: props.sourceSize.width * pxPerUnit,
				height: props.sourceSize.height * pxPerUnit,
				transform: `matrix(${a}, ${b}, ${c}, ${d}, ${e * pxPerUnit}, ${f * pxPerUnit})`,
				opacity: props.opacity,
			}}
		/>
	);
}
