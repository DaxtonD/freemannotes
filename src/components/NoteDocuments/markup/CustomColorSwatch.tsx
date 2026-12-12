import React from 'react';
import { createPortal } from 'react-dom';
import { ColorPicker } from '../../ColorPicker/ColorPicker';
import { readCustomMarkupColor, rememberCustomMarkupColor, isMarkupColor, type CustomColorSlot } from './markupCustomColor';
import styles from './CustomColorSwatch.module.css';

// The custom slot at the end of a row of colour swatches (markupCustomColor.ts). It shows the last
// custom colour this row used, marked with a little rainbow badge, or a rainbow if there isn't one
// yet. Tapping it uses that colour; tapping it again while it's the one in use opens the picker to
// change it, the way the "custom colour" well in most paint programs works. One extra swatch, so
// the phone's tool bar doesn't get any wider than it has to.
//
// The picker is the app's own (components/ColorPicker), in a card over the viewer, the same one
// the highlighter and Bubble view use. It used to be the browser's native colour dialog, which
// looks different on every system, speaks the system's language instead of the app's, and on a
// phone is a poor fit (his ask). Nothing changes until Apply, so a drag across the picker is one
// shared edit and one undo step, not hundreds.

type Translate = (key: string) => string;

type CustomColorSwatchProps = {
	t: Translate;
	slot: CustomColorSlot;
	/** The colour in use now. */
	value: string | null | undefined;
	/** The row's own colours: anything else in use is the custom one. */
	palette: readonly string[];
	onPick: (color: string) => void;
	/** The row's own swatch classes, so it sits in the row like the others. */
	className: string;
	activeClassName: string;
};

export function CustomColorSwatch(props: CustomColorSwatchProps): React.JSX.Element {
	const { t, slot } = props;
	const [remembered, setRemembered] = React.useState<string | null>(() => readCustomMarkupColor(slot));
	const [pickerOpen, setPickerOpen] = React.useState(false);
	const value = isMarkupColor(props.value) ? props.value.toLowerCase() : null;
	const active = value !== null && !props.palette.some((color) => color.toLowerCase() === value);
	const shown = active ? value : remembered;

	React.useEffect(() => {
		if (!pickerOpen) return undefined;
		const onKeyDown = (event: KeyboardEvent): void => {
			if (event.key !== 'Escape') return;
			// The picker first; the viewer's own Esc handling gets the next one.
			event.stopPropagation();
			setPickerOpen(false);
		};
		window.addEventListener('keydown', onKeyDown, true);
		return () => window.removeEventListener('keydown', onKeyDown, true);
	}, [pickerOpen]);

	const apply = (hex: string): void => {
		setPickerOpen(false);
		const color = rememberCustomMarkupColor(slot, hex);
		if (!color) return;
		setRemembered(color);
		props.onPick(color);
	};

	const label = !shown ? t('documents.markupColorCustomPick') : active ? t('documents.markupColorCustomChange') : t('documents.markupColorCustom');
	return (
		<span className={styles.wrap}>
			<button
				type="button"
				role="radio"
				aria-checked={active}
				className={`${props.className} ${styles.custom}${shown ? '' : ` ${styles.rainbow}`}${active ? ` ${props.activeClassName}` : ''}`}
				style={shown ? { background: shown } : undefined}
				onClick={() => (shown && !active ? props.onPick(shown) : setPickerOpen(true))}
				aria-label={label}
				title={label}
				data-custom-color={slot}
			/>
			{pickerOpen && typeof document !== 'undefined'
				? createPortal(
					<div
						className={styles.backdrop}
						onClick={(event) => {
							if (event.target === event.currentTarget) setPickerOpen(false);
						}}
					>
						<div className={styles.card} role="dialog" aria-label={label} data-markup-color-picker={slot}>
							<ColorPicker initialColor={shown ?? '#ffd400'} allowHexInput applyLabel={t('colorPicker.apply')} onApply={apply} />
							<button type="button" className={styles.close} onClick={() => setPickerOpen(false)}>
								{t('common.close')}
							</button>
						</div>
					</div>,
					document.body,
				)
				: null}
		</span>
	);
}
