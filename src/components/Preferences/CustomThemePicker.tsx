import React from 'react';
import { createPortal } from 'react-dom';
import { ColorPicker } from '../ColorPicker/ColorPicker';
import { useBackdropDismiss } from '../../core/backdropDismiss';
import { useBackButtonLayer, useBackButtonTarget } from '../../core/backButtonLayer';
import type { CustomThemeColors, CustomThemeKey } from '../../core/customTheme';
import { needsThemeSample, ThemeSample } from './CustomThemeSample';
import styles from './CustomThemePicker.module.css';

// Your theme's colour picker. While it's open the Appearance window steps aside (AppearanceModal's
// peeking class) and this sits at the bottom of the screen, so the notes above it show the colours
// as they're dragged. Before this, the window covered the very grid you were trying to judge.
//
// The arrows move to the next colour without leaving. Done, or a tap on the notes above, keeps
// what's picked; Cancel, Back and Esc put back the colours as they were when it opened, all of
// them, since changing one of the four works the other nine out again. Either way the window comes
// back as it was: it was only hidden, never closed.
//
// It's the app's own picker (components/ColorPicker), not the browser's. The browser's colour box
// isn't part of the page, so the click that closed it landed beside the Appearance window and
// closed that too (desktop); on a phone it's a different dialog on every system and didn't open on
// the colour already there.

const HISTORY_KEY = '__customThemePicker';

export function CustomThemePicker(props: {
	t: (key: string) => string;
	/** The colours on show in the editor, in its order: the four, then the nine if shown. */
	keys: readonly CustomThemeKey[];
	colorKey: CustomThemeKey;
	labelOf: (key: CustomThemeKey) => string;
	draft: CustomThemeColors;
	onColorKeyChange: (key: CustomThemeKey) => void;
	onColorChange: (key: CustomThemeKey, hex: string) => void;
	onDone: () => void;
	onCancel: () => void;
}): React.JSX.Element | null {
	const { t, keys, colorKey } = props;
	const index = Math.max(0, keys.indexOf(colorKey));
	const step = (delta: number) => props.onColorKeyChange(keys[(index + delta + keys.length) % keys.length]);

	const cancelRef = React.useRef(props.onCancel);
	cancelRef.current = props.onCancel;
	const cancel = React.useCallback(() => cancelRef.current(), []);

	// The phone's Back closes this, not the window under it.
	const back = useBackButtonLayer(HISTORY_KEY, true, cancel);
	useBackButtonTarget(cancel, false, back.targetRef);

	React.useEffect(() => {
		const onKeyDown = (event: KeyboardEvent): void => {
			if (event.key !== 'Escape') return;
			// This first; the window's own Esc would close the whole thing.
			event.stopPropagation();
			event.preventDefault();
			cancel();
		};
		window.addEventListener('keydown', onKeyDown, true);
		return () => window.removeEventListener('keydown', onKeyDown, true);
	}, [cancel]);

	// Focus comes in here, and goes back to the swatch that opened it.
	const dockRef = React.useRef<HTMLDivElement | null>(null);
	React.useEffect(() => {
		const opener = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
		dockRef.current?.focus({ preventScroll: true });
		return () => {
			window.requestAnimationFrame(() => {
				if (opener?.isConnected) opener.focus({ preventScroll: true });
			});
		};
	}, []);

	// Typing in the hex field raises a phone's keyboard over the bottom of the screen, where the
	// picker sits, so the picker rides up above it: the part of the screen the keyboard covers,
	// measured the way the checklist editors do (innerHeight minus the visible viewport's bottom).
	// A browser that shrinks the page for the keyboard instead reads 0, and the layer shrinks with
	// the page. The sample steps aside meanwhile, as there's no room for both above a keyboard.
	const [keyboardInset, setKeyboardInset] = React.useState(0);
	React.useEffect(() => {
		const viewport = typeof window !== 'undefined' ? window.visualViewport : null;
		if (!viewport) return undefined;
		const measure = () => setKeyboardInset(Math.max(0, Math.round(window.innerHeight - (viewport.offsetTop + viewport.height))));
		measure();
		viewport.addEventListener('resize', measure);
		viewport.addEventListener('scroll', measure);
		return () => {
			viewport.removeEventListener('resize', measure);
			viewport.removeEventListener('scroll', measure);
		};
	}, []);

	const backdrop = useBackdropDismiss(props.onDone);

	if (typeof document === 'undefined') return null;
	const label = props.labelOf(colorKey);
	return createPortal(
		<div
			className={styles.layer}
			role="presentation"
			data-custom-theme-picker=""
			style={keyboardInset > 0 ? { paddingBottom: keyboardInset } : undefined}
			{...backdrop}
		>
			{needsThemeSample(colorKey) && keyboardInset === 0 ? <ThemeSample t={t} /> : null}
			<div ref={dockRef} className={styles.dock} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>
				<div className={styles.nav}>
					<button
						type="button"
						className={styles.navButton}
						onClick={() => step(-1)}
						disabled={keys.length < 2}
						aria-label={t('prefs.customThemePrevColor')}
					>
						<span aria-hidden="true">‹</span>
					</button>
					<span className={styles.name}>{label}</span>
					<button
						type="button"
						className={styles.navButton}
						onClick={() => step(1)}
						disabled={keys.length < 2}
						aria-label={t('prefs.customThemeNextColor')}
					>
						<span aria-hidden="true">›</span>
					</button>
				</div>
				<ColorPicker
					key={colorKey}
					initialColor={props.draft[colorKey]}
					allowHexInput
					applyLabel={t('common.done')}
					onApply={props.onDone}
					onChange={(hex) => props.onColorChange(colorKey, hex)}
					showApply={false}
				/>
				<div className={styles.actions}>
					<button type="button" className={styles.secondary} onClick={props.onCancel}>
						{t('common.cancel')}
					</button>
					<button type="button" className={styles.primary} onClick={props.onDone}>
						{t('common.done')}
					</button>
				</div>
			</div>
		</div>,
		document.body,
	);
}
