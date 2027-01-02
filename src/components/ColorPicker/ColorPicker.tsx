import React from 'react';
import { normalizeHexColor, parseColor, readableTextColor, toHex } from '../../core/colorContrast';
import { useI18n } from '../../core/i18n';
import { hsvToRgb, rgbToHsv, type Hsv } from './hsv';
import styles from './ColorPicker.module.css';

/**
 * Pick any colour: a saturation/brightness square, a hue strip, a hex field, and a preview that
 * shows text on the colour in the ink it will actually get. Nothing is applied until Apply, so a
 * drag across the square is one change to the note (or one preferences save), not hundreds.
 *
 * Used by the editor's highlight menu, Bubble view's workspace colours, PDF markup's custom colour,
 * and Your theme (which shows every change live through `onChange`). Mount it fresh
 * (a `key`) for each thing it is opened on; it takes its starting colour once.
 */

type ColorPickerProps = {
	/** Where the picker starts, as `#rrggbb`. Anything unparseable starts on a warm yellow. */
	initialColor: string | null | undefined;
	/**
	 * Whether the hex value can be typed. Off inside the phone's editor toolbar: focusing a text
	 * field there takes focus off the note, and that toolbar only exists while the note has it.
	 */
	allowHexInput: boolean;
	/**
	 * Keep focus where it is (the note being edited) when the picker is pressed. The drag areas
	 * always do this; it's the buttons that need telling.
	 */
	keepFocus?: boolean;
	applyLabel: string;
	onApply: (hex: string) => void;
	/**
	 * Every change as it happens, for a picker whose colour shows live (Your theme). Not called for
	 * the starting colour.
	 */
	onChange?: (hex: string) => void;
	/** False when the caller has its own Done/Cancel row. Enter still applies. */
	showApply?: boolean;
};

const FALLBACK_START = '#ffd54f';
const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));

export function ColorPicker(props: ColorPickerProps) {
	const { t } = useI18n();
	const { allowHexInput, keepFocus = false, applyLabel, onApply, showApply = true } = props;
	const [hsv, setHsv] = React.useState<Hsv>(() => rgbToHsv(parseColor(props.initialColor) ?? parseColor(FALLBACK_START)!));
	// The hex field's own text while somebody is typing in it, so a half-typed "#4a" isn't
	// overwritten by the colour it doesn't describe yet.
	const [hexDraft, setHexDraft] = React.useState<string | null>(null);

	const rgb = hsvToRgb(hsv);
	const hex = toHex(rgb);
	const ink = readableTextColor(rgb);
	const pureHue = toHex(hsvToRgb({ h: hsv.h, s: 1, v: 1 }));

	// The colour it opened on counts as already reported, so opening it changes nothing.
	const onChangeRef = React.useRef(props.onChange);
	onChangeRef.current = props.onChange;
	const reportedRef = React.useRef(hex);
	React.useEffect(() => {
		if (reportedRef.current === hex) return;
		reportedRef.current = hex;
		onChangeRef.current?.(hex);
	}, [hex]);

	const holdFocus = (event: React.SyntheticEvent): void => {
		if (keepFocus) event.preventDefault();
	};

	const trackSquare = (event: React.PointerEvent<HTMLDivElement>): void => {
		const rect = event.currentTarget.getBoundingClientRect();
		const s = clamp01((event.clientX - rect.left) / Math.max(1, rect.width));
		const v = 1 - clamp01((event.clientY - rect.top) / Math.max(1, rect.height));
		setHsv((previous) => ({ ...previous, s, v }));
	};
	const trackHue = (event: React.PointerEvent<HTMLDivElement>): void => {
		const rect = event.currentTarget.getBoundingClientRect();
		// 359.9 rather than 360 at the right end, so the thumb stays at the end it was dragged to
		// instead of wrapping to red at the start.
		const h = clamp01((event.clientX - rect.left) / Math.max(1, rect.width)) * 359.9;
		setHsv((previous) => ({ ...previous, h }));
	};
	const dragHandlers = (track: (event: React.PointerEvent<HTMLDivElement>) => void) => ({
		onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => {
			// Always: a drag here must neither select text behind it nor take focus off the note.
			event.preventDefault();
			event.currentTarget.setPointerCapture?.(event.pointerId);
			track(event);
		},
		onPointerMove: (event: React.PointerEvent<HTMLDivElement>) => {
			if (event.currentTarget.hasPointerCapture?.(event.pointerId)) track(event);
		},
		onPointerUp: (event: React.PointerEvent<HTMLDivElement>) => {
			event.currentTarget.releasePointerCapture?.(event.pointerId);
		},
		onMouseDown: (event: React.MouseEvent<HTMLDivElement>) => event.preventDefault(),
	});

	const handleSquareKey = (event: React.KeyboardEvent<HTMLDivElement>): void => {
		const step = event.shiftKey ? 0.1 : 0.02;
		const moves: Record<string, Partial<Hsv>> = {
			ArrowLeft: { s: clamp01(hsv.s - step) },
			ArrowRight: { s: clamp01(hsv.s + step) },
			ArrowUp: { v: clamp01(hsv.v + step) },
			ArrowDown: { v: clamp01(hsv.v - step) },
		};
		if (event.key === 'Enter') {
			event.preventDefault();
			onApply(hex);
			return;
		}
		const move = moves[event.key];
		if (!move) return;
		event.preventDefault();
		setHsv((previous) => ({ ...previous, ...move }));
	};
	const handleHueKey = (event: React.KeyboardEvent<HTMLDivElement>): void => {
		const step = event.shiftKey ? 15 : 2;
		if (event.key === 'Enter') {
			event.preventDefault();
			onApply(hex);
			return;
		}
		if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
		event.preventDefault();
		const delta = event.key === 'ArrowLeft' ? -step : step;
		setHsv((previous) => ({ ...previous, h: Math.max(0, Math.min(359.9, previous.h + delta)) }));
	};

	const handleHexChange = (event: React.ChangeEvent<HTMLInputElement>): void => {
		const text = event.target.value;
		setHexDraft(text);
		const typed = normalizeHexColor(text);
		if (typed) setHsv((previous) => rgbToHsv(parseColor(typed)!, previous.h));
	};

	return (
		<div className={styles.picker}>
			<div
				className={styles.square}
				style={{ backgroundColor: pureHue }}
				role="slider"
				tabIndex={0}
				aria-label={t('colorPicker.saturationBrightness')}
				aria-valuetext={hex}
				aria-valuenow={Math.round(hsv.s * 100)}
				aria-valuemin={0}
				aria-valuemax={100}
				onKeyDown={handleSquareKey}
				{...dragHandlers(trackSquare)}
			>
				<span
					className={styles.squareThumb}
					style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, backgroundColor: hex }}
					aria-hidden="true"
				/>
			</div>
			<div
				className={styles.hue}
				role="slider"
				tabIndex={0}
				aria-label={t('colorPicker.hue')}
				aria-valuenow={Math.round(hsv.h)}
				aria-valuemin={0}
				aria-valuemax={360}
				onKeyDown={handleHueKey}
				{...dragHandlers(trackHue)}
			>
				<span className={styles.hueThumb} style={{ left: `${(hsv.h / 359.9) * 100}%`, backgroundColor: pureHue }} aria-hidden="true" />
			</div>
			<div className={styles.footer}>
				<span className={styles.preview} style={{ backgroundColor: hex, color: ink }} aria-hidden="true">Aa</span>
				{allowHexInput ? (
					<input
						className={styles.hexInput}
						type="text"
						value={hexDraft ?? hex}
						// Room for a pasted value with spaces around it; normalizeHexColor trims them.
						maxLength={16}
						spellCheck={false}
						autoCapitalize="off"
						autoComplete="off"
						aria-label={t('colorPicker.hex')}
						onFocus={() => setHexDraft(hex)}
						onBlur={() => setHexDraft(null)}
						onChange={handleHexChange}
						onKeyDown={(event) => {
							if (event.key !== 'Enter') return;
							event.preventDefault();
							onApply(hex);
						}}
					/>
				) : (
					<span className={styles.hexText} aria-label={t('colorPicker.hex')}>{hex}</span>
				)}
				{showApply ? (
					<button
						type="button"
						className={styles.apply}
						onPointerDown={holdFocus}
						onMouseDown={holdFocus}
						onClick={() => onApply(hex)}
					>
						{applyLabel}
					</button>
				) : null}
			</div>
		</div>
	);
}
