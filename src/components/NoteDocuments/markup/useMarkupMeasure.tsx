import React from 'react';
import { MarkupScalePanel } from './MarkupScalePanel';
import type { MarkupMeasureControls } from './MarkupToolbar';
import { scaleLabel } from './markupMeasure';
import { createMarkupDraftStore } from './markupStore';
import type { MarkupTool, PageScale } from './markupTypes';
import type { PolyControls } from './useMarkupDrawing';

// Measuring's moving parts: the scale panel, a calibration line waiting for its real length, and a
// path or area in progress. Lifted out of PdfViewer.tsx as it was, so a drawing in Advanced mode
// measures exactly the way a print does.

export const MEASURE_TOOLS: ReadonlySet<MarkupTool> = new Set<MarkupTool>(['length', 'path', 'area', 'calibrate']);

type Translate = (key: string) => string;

export function useMarkupMeasure(args: {
	tool: MarkupTool | null;
	toolRef: { readonly current: MarkupTool | null };
	/** Switches tool without remembering it: calibrating is a one-off, and so is coming back from it. */
	setTool: (tool: MarkupTool) => void;
	polyControlsRef: React.MutableRefObject<PolyControls | null>;
}) {
	const { tool, toolRef, setTool, polyControlsRef } = args;
	const [scalePanelOpen, setScalePanelOpen] = React.useState(false);
	const [calibrationPage, setCalibrationPage] = React.useState<number | null>(null);
	// The calibration line itself moves with every pointer event while its ends are dragged, so it
	// lives in a small store the line and the scale panel subscribe to, not in the viewer's state.
	const [calibrationStore] = React.useState(createMarkupDraftStore);
	const [polyPoints, setPolyPoints] = React.useState(0);
	// The measuring tool to go back to once a calibration is set or cancelled.
	const toolBeforeCalibrateRef = React.useRef<MarkupTool>('length');

	// Leaving the measuring tools puts the scale panel and any half-done calibration away.
	React.useEffect(() => {
		if (tool && MEASURE_TOOLS.has(tool)) return;
		setScalePanelOpen(false);
		calibrationStore.set(null);
		setCalibrationPage(null);
		setPolyPoints(0);
	}, [calibrationStore, tool]);

	const startCalibrating = React.useCallback((): void => {
		const current = toolRef.current;
		if (current && current !== 'calibrate' && MEASURE_TOOLS.has(current)) toolBeforeCalibrateRef.current = current;
		calibrationStore.set(null);
		setCalibrationPage(null);
		setScalePanelOpen(false);
		setTool('calibrate');
	}, [calibrationStore, setTool, toolRef]);

	// A calibration line was drawn: it stays up for fine-tuning while the panel asks for its real length.
	const handleCalibrate = React.useCallback((page: number): void => {
		setCalibrationPage(page);
		setScalePanelOpen(true);
	}, []);

	const closeScalePanel = React.useCallback((): void => {
		setScalePanelOpen(false);
		calibrationStore.set(null);
		setCalibrationPage(null);
		if (toolRef.current === 'calibrate') setTool(toolBeforeCalibrateRef.current);
	}, [calibrationStore, setTool, toolRef]);
	const closeScalePanelRef = React.useRef(closeScalePanel);
	closeScalePanelRef.current = closeScalePanel;

	/** The tool bar's `measure` and `panel` props, for the page in view (or the one being calibrated). */
	const toolbarProps = (view: {
		currentPage: number;
		pageScales: ReadonlyMap<number, PageScale>;
		setPageScale: (page: number, scale: PageScale | null) => void;
		placement: 'top' | 'bottom';
		t: Translate;
	}): { measure: MarkupMeasureControls | null; panel: React.ReactNode } => {
		if (!tool || !MEASURE_TOOLS.has(tool)) return { measure: null, panel: null };
		const { t, setPageScale } = view;
		// The scale shown and set is the page being calibrated, otherwise the page in view.
		const scalePage = calibrationPage ?? Math.max(1, view.currentPage);
		const scaleForPage = view.pageScales.get(scalePage) ?? null;
		return {
			measure: {
				scaleLabel: scaleLabel(scaleForPage, t),
				hasScale: scaleForPage !== null,
				scaleOpen: scalePanelOpen,
				onToggleScale: () => (scalePanelOpen ? closeScalePanel() : setScalePanelOpen(true)),
				polyPoints,
				onFinishPoly: () => polyControlsRef.current?.finish(),
				onUndoPolyPoint: () => polyControlsRef.current?.undoPoint(),
			},
			panel: scalePanelOpen ? (
				<MarkupScalePanel
					key={`${scalePage}:${calibrationPage !== null ? 'calibrate' : 'set'}`}
					placement={view.placement}
					page={scalePage}
					scale={scaleForPage}
					calibration={calibrationPage !== null ? calibrationStore : null}
					t={t}
					onApply={(fields) => setPageScale(scalePage, { ...fields, page: scalePage, updatedAt: Date.now() })}
					onApplyCalibration={(fields) => {
						setPageScale(scalePage, { ...fields, page: scalePage, updatedAt: Date.now() });
						closeScalePanel();
					}}
					onStartCalibrate={startCalibrating}
					onRemove={() => setPageScale(scalePage, null)}
					onClose={closeScalePanel}
				/>
			) : null,
		};
	};

	return {
		calibrationStore,
		handleCalibrate,
		/** Points so far in a path, area, polygon or polyline being put down (the Shapes tool reads it too). */
		polyPoints,
		setPolyPoints,
		closeScalePanelRef,
		toolbarProps,
	};
}
