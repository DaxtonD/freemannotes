import React from 'react';
import type { MarkupLayerEntry } from './useMarkupLayers';
import styles from './Markup.module.css';
import layerStyles from './MarkupLayers.module.css';

// The tool bar's "Move to layer" list: every layer except the one the selection is already on
// (only the active layer's markup can be selected), top first. Floats where the symbol library
// does and closes the same way: a press anywhere else, Escape, or picking a layer.

export function MarkupLayerMenu(props: {
	placement: 'top' | 'bottom';
	targets: readonly MarkupLayerEntry[];
	t: (key: string) => string;
	onPick: (layerId: string) => void;
	onClose: () => void;
}): React.JSX.Element {
	const { t, onClose } = props;
	const rootRef = React.useRef<HTMLDivElement | null>(null);

	React.useEffect(() => {
		const onPointerDown = (event: PointerEvent): void => {
			const target = event.target as Element | null;
			// The button that opened it handles its own toggle.
			if (!target || rootRef.current?.contains(target) || target.closest?.('[data-layer-menu-toggle]')) return;
			onClose();
		};
		document.addEventListener('pointerdown', onPointerDown, true);
		return () => document.removeEventListener('pointerdown', onPointerDown, true);
	}, [onClose]);

	return (
		<div
			ref={rootRef}
			className={`${styles.library} ${props.placement === 'bottom' ? styles.libraryBottom : styles.libraryTop}`}
			role="dialog"
			aria-label={t('documents.markupMoveToLayer')}
			// The tool bar swallows mouse presses to keep focus in a text note; the list needs its scrollbar.
			onMouseDown={(event) => event.stopPropagation()}
			onKeyDown={(event) => {
				if (event.key === 'Escape') {
					event.preventDefault();
					event.stopPropagation();
					onClose();
				}
			}}
		>
			<p className={layerStyles.menuTitle}>{t('documents.markupMoveToLayer')}</p>
			<div className={layerStyles.menuList} role="menu">
				{props.targets.map((layer) => (
					<button key={layer.id} type="button" role="menuitem" className={layerStyles.menuItem} onClick={() => props.onPick(layer.id)}>
						<span
							className={`${layerStyles.dot}${layer.color ? '' : ` ${layerStyles.dotEmpty}`}`}
							style={layer.color ? { background: layer.color } : undefined}
							aria-hidden="true"
						/>
						<span className={layerStyles.nameText}>{layer.name}</span>
					</button>
				))}
			</div>
		</div>
	);
}
