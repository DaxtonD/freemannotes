import React from 'react';
import * as ReactDOM from 'react-dom';
import { getWorkspaceBubbleColorSchemeOverridden, toWorkspaceBubbleColorStyle, WORKSPACE_COLOR_TOKENS } from '../../core/bubbleWorkspaceColors';
import type { ThemeId } from '../../core/theme';

/**
 * The popover of colour swatches you get in Bubble view by clicking a
 * workspace's colour dot in the sidebar.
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
	/** The colour this workspace has been given, if it has been given one. */
	selectedToken: string | undefined;
	onPick: (token: string) => void;
	/** A press landed outside the popover. */
	onClose: () => void;
};

// The popover's rendered size. Positioning needs it before the popover exists,
// so it's written down rather than measured. Keep in step with
// `.sidebar-bubble-color-picker` in layout.css.
const PICKER_HEIGHT = 162;
const PICKER_WIDTH = 212;
const MARGIN = 6;

export function BubbleWorkspaceColorPicker(props: BubbleWorkspaceColorPickerProps) {
	const { workspaceId, anchorRect, themeId, selectedToken, onPick } = props;
	const pickerRef = React.useRef<HTMLDivElement | null>(null);
	// The listener is attached once per workspace; this lets it call the latest
	// onClose without re-attaching every time App re-renders with a new closure.
	const onCloseRef = React.useRef(props.onClose);
	onCloseRef.current = props.onClose;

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

	const spaceBelow = window.innerHeight - anchorRect.bottom;
	const top = spaceBelow >= PICKER_HEIGHT + MARGIN
		? anchorRect.bottom + MARGIN
		: anchorRect.top - PICKER_HEIGHT - MARGIN;
	const left = Math.min(anchorRect.left, window.innerWidth - PICKER_WIDTH - MARGIN);

	return ReactDOM.createPortal(
		<div
			ref={pickerRef}
			className="sidebar-bubble-color-picker"
			role="listbox"
			aria-label="Bubble color"
			style={{ top, left }}
			onMouseDown={(e) => e.stopPropagation()}
			onTouchStart={(e) => e.stopPropagation()}
		>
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
		</div>,
		document.body,
	);
}
