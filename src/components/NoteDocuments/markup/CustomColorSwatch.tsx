import React from 'react';
import { isMarkupColor, readCustomMarkupColor, rememberCustomMarkupColor, type CustomColorSlot } from './markupCustomColor';
import styles from './CustomColorSwatch.module.css';

// The custom slot at the end of a row of colour swatches (markupCustomColor.ts). It shows the last
// custom colour this row used, marked with a little rainbow badge, or a rainbow if there isn't one
// yet. Tapping it uses that colour; tapping it again while it's the one in use opens the picker to
// change it, the way the "custom colour" well in most paint programs works. One extra swatch, so
// the phone's tool bar doesn't get any wider than it has to.
//
// The picker's colour is applied when it's closed (`change`), not on every drag inside it
// (`input`, which is what React's onChange listens to): on a selected markup or a layer each of
// those would be its own shared edit and its own undo step.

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
	const inputRef = React.useRef<HTMLInputElement | null>(null);
	const [remembered, setRemembered] = React.useState<string | null>(() => readCustomMarkupColor(slot));
	const value = isMarkupColor(props.value) ? props.value.toLowerCase() : null;
	const active = value !== null && !props.palette.some((color) => color.toLowerCase() === value);
	const shown = active ? value : remembered;
	const onPickRef = React.useRef(props.onPick);
	onPickRef.current = props.onPick;

	React.useEffect(() => {
		const input = inputRef.current;
		if (!input) return undefined;
		const onChange = (): void => {
			const color = rememberCustomMarkupColor(slot, input.value);
			if (!color) return;
			setRemembered(color);
			onPickRef.current(color);
		};
		input.addEventListener('change', onChange);
		return () => input.removeEventListener('change', onChange);
	}, [slot]);

	const openPicker = (): void => {
		const input = inputRef.current;
		if (!input) return;
		input.value = shown ?? '#ffd400';
		try {
			if (typeof input.showPicker === 'function') {
				input.showPicker();
				return;
			}
		} catch {
			// Not allowed here (some browsers refuse showPicker on a hidden input): click it instead.
		}
		input.click();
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
				onClick={() => (shown && !active ? props.onPick(shown) : openPicker())}
				aria-label={label}
				title={label}
				data-custom-color={slot}
			/>
			<input ref={inputRef} type="color" className={styles.input} tabIndex={-1} aria-hidden="true" />
		</span>
	);
}
