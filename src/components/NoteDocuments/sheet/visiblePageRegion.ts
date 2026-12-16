// The page you're looking at, and the part of it on screen, in page units: what "put it where I
// can see it" means (Add rails puts a rail pair there, rails.ts). The page is the one taking up
// most of the scroller, by area, not just the one under its middle.

export type VisiblePageRegion = {
	page: number;
	size: { width: number; height: number };
	region: { x: number; y: number; w: number; h: number };
};

export function visiblePageRegion(scroller: HTMLElement, sizeOf: (page: number) => { width: number; height: number } | null | undefined): VisiblePageRegion | null {
	const view = scroller.getBoundingClientRect();
	let best: (VisiblePageRegion & { area: number }) | null = null;
	for (const element of Array.from(scroller.querySelectorAll<HTMLElement>('[data-pdf-page]'))) {
		const page = Number(element.dataset.pdfPage);
		const size = Number.isFinite(page) ? sizeOf(page) : null;
		if (!size) continue;
		const box = element.getBoundingClientRect();
		const left = Math.max(box.left, view.left);
		const right = Math.min(box.right, view.right);
		const top = Math.max(box.top, view.top);
		const bottom = Math.min(box.bottom, view.bottom);
		if (right <= left || bottom <= top || box.width <= 0 || box.height <= 0) continue;
		const area = (right - left) * (bottom - top);
		if (best && area <= best.area) continue;
		const unitsX = size.width / box.width;
		const unitsY = size.height / box.height;
		best = {
			page,
			size,
			area,
			region: { x: (left - box.left) * unitsX, y: (top - box.top) * unitsY, w: (right - left) * unitsX, h: (bottom - top) * unitsY },
		};
	}
	if (!best) return null;
	const { area: _area, ...result } = best;
	return result;
}
