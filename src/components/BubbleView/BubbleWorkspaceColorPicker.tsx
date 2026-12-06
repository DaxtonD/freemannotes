import React from 'react';
import * as ReactDOM from 'react-dom';
import { getWorkspaceBubbleColorSchemeOverridden, isCustomWorkspaceColor, toWorkspaceBubbleColorStyle, WORKSPACE_COLOR_TOKENS } from '../../core/bubbleWorkspaceColors';
import { useI18n } from '../../core/i18n';
import type { ThemeId } from '../../core/theme';
import { ColorPicker } from '../ColorPicker/ColorPicker';

/**
 * The popover of colour swatches you get in Bubble view by clicking a
 * workspace's colour dot in the sidebar, with a "Custom color" button under
 * them that swaps the swatches for a full picker.
 *
 * Carved out of App.tsx. App still decides whether it's open and on which
 * workspace, because App draws the dots and highlights the one this is open
 * for, and App still owns the saved colours, which half the Bubble view reads.
 * What moved is everything that only exists while the popover is up: where it
 * sits, the swatches, and the "press anywhere else to close" listener. Mount it
 * only while open; the listener comes and goes with it.
 *
 * It's a portal on `document.body` so it escapes the sidebar's
 * `overflow: hidden`, whatever the sidebar's scroll position.
 */

type BubbleWorkspaceColorPickerProps = {
	workspaceId: string;
	/** Where the workspace's colour dot is. The popover opens below it, or above if there's no room. */
	anchorRect: DOMRect;
	themeId: ThemeId;
	/** The colour this workspace has been given, if it has been given one: a token, or `#rrggbb`. */
	selectedToken: string | undefined;
	onPick: (token: string) => void;
	/** A press landed outside the popover. */
	onClose: () => void;
};

// Its size before it has been drawn, for the very first placement. After that it is measured,
// because the custom picker is much taller than the swatches. The width is fixed in layout.css
// (`.sidebar-bubble-color-picker`); keep the two in step.
const INITIAL_PICKER_HEIGHT = 200;
const PICKER_WIDTH = 213;
const MARGIN = 6;

export function BubbleWorkspaceColorPicker(props: BubbleWorkspaceColorPickerProps) {
	const { workspaceId, anchorRect, themeId, selectedToken, onPick } = props;
	const { t } = useI18n();
	const pickerRef = React.useRef<HTMLDivElement | null>(null);
	const [view, setView] = React.useState<'swatches' | 'custom'>('swatches');
	const [pickerHeight, setPickerHeight] = React.useState(INITIAL_PICKER_HEIGHT);
	// The listener is attached once per workspace; this lets it call the latest
	// onClose without re-attaching every time App re-renders with a new closure.
	const onCloseRef = React.useRef(props.onClose);
	onCloseRef.current = props.onClose;
	const customSelected = isCustomWorkspaceColor(selectedToken);

	// Close the picker when the user clicks or taps outside it.
	React.useEffect(() => {
		const close = (e: MouseEvent | TouchEvent): void => {
			// Skip closing when the interaction is inside the picker itself.
			if (pickerRef.current?.contains(e.target as Node)) return;
			onCloseRef.current();
		};
		window.addEventListener('mousedown', close, true);
		window.addEventListener('touchstart', close, true);
		return () => {
			window.removeEventListener('mousedown', close, true);
			window.removeEventListener('touchstart', close, true);
		};
	}, [workspaceId]);

	// Re-placed from its real height after every draw; settles in one pass since it only sets a
	// height that differs.
	React.useLayoutEffect(() => {
		const height = pickerRef.current?.offsetHeight;
		if (height && height !== pickerHeight) setPickerHeight(height);
	});

	const spaceBelow = window.innerHeight - anchorRect.bottom;
	const preferredTop = spaceBelow >= pickerHeight + MARGIN
		? anchorRect.bottom + MARGIN
		: anchorRect.top - pickerHeight - MARGIN;
	// Neither off the top nor the bottom, whichever way it opened.
	const top = Math.max(MARGIN, Math.min(preferredTop, window.innerHeight - pickerHeight - MARGIN));
	const left = Math.max(MARGIN, Math.min(anchorRect.left, window.innerWidth - PICKER_WIDTH - MARGIN));

	return ReactDOM.createPortal(
		<div
			ref={pickerRef}
			className="sidebar-bubble-color-picker"
			style={{ top, left }}
			onMouseDown={(e) => e.stopPropagation()}
			onTouchStart={(e) => e.stopPropagation()}
		>
			{view === 'swatches' ? (
				<>
					<div className="sidebar-bubble-color-picker-grid" role="listbox" aria-label="Bubble color">
						{WORKSPACE_COLOR_TOKENS.map((token) => {
							const scheme = getWorkspaceBubbleColorSchemeOverridden(themeId, workspaceId, { [workspaceId]: token });
							const isSelected = selectedToken === token;
							return (
								<button
									key={token}
									type="button"
									role="option"
									aria-selected={isSelected}
									className={`sidebar-bubble-color-picker-swatch${isSelected ? ' is-selected' : ''}`}
									style={toWorkspaceBubbleColorStyle(scheme)}
									title={token}
									onClick={(e) => {
										e.stopPropagation();
										onPick(token);
									}}
								/>
							);
						})}
					</div>
					<button
						type="button"
						className={`sidebar-bubble-color-picker-custom${customSelected ? ' is-selected' : ''}`}
						aria-pressed={customSelected}
						onClick={(e) => {
							e.stopPropagation();
							setView('custom');
						}}
					>
						<span
							className="sidebar-bubble-color-picker-custom-dot"
							style={customSelected ? { background: selectedToken } : undefined}
							aria-hidden="true"
						/>
						{t('colorPicker.custom')}
					</button>
				</>
			) : (
				<>
					<div className="sidebar-bubble-color-picker-header">
						<button
							type="button"
							className="sidebar-bubble-color-picker-back"
							aria-label={t('common.back')}
							onClick={(e) => {
								e.stopPropagation();
								setView('swatches');
							}}
						>
							<span aria-hidden="true">‹</span>
						</button>
						<span className="sidebar-bubble-color-picker-title">{t('colorPicker.custom')}</span>
					</div>
					<ColorPicker
						key={workspaceId}
						// Starts on the colour the workspace has now, custom or not, so a small
						// adjustment is a small drag.
						initialColor={getWorkspaceBubbleColorSchemeOverridden(themeId, workspaceId, selectedToken ? { [workspaceId]: selectedToken } : undefined).cardBackground}
						allowHexInput
						applyLabel={t('colorPicker.apply')}
						onApply={(hex) => onPick(hex)}
					/>
				</>
			)}
		</div>,
		document.body,
	);
}
