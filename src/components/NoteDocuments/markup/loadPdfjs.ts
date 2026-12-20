/** pdf.js, loaded the first time something needs to read a page's shape outside the viewer. */
export async function loadPdfjs(): Promise<typeof import('pdfjs-dist')> {
	const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
	// The viewer sets this too when it loads; whichever gets there first is fine.
	if (!pdfjs.GlobalWorkerOptions.workerSrc) pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
	return pdfjs;
}
