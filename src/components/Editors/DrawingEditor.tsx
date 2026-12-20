import React, { useMemo, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faBell, faEllipsisVertical, faLayerGroup, faPalette, faSliders, faTag, faThumbtack, faUserPlus } from '@fortawesome/free-solid-svg-icons';
import type { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';
import { getDeviceId } from '../../core/deviceId';
import { useBodyScrollLock } from '../../core/useBodyScrollLock';
import { useI18n } from '../../core/i18n';
import { useChosenNoteBanner, useDefaultNoteBannersEnabled } from '../../core/noteBannerDefaults';
import { readEffectiveNoteColorToken, resolveThemeNoteColorModel } from '../../core/noteColors';
import { getUserNoteColorToken, hasUserNoteColorPref, saveUserNoteColorToken, subscribeNoteColorPrefs } from '../../core/noteColorPreferences';
import { saveUserNoteBannerFile } from '../../core/noteBannerPreferences';
import type { ThemeId } from '../../core/theme';
import { useIsCoarsePointer } from '../../core/useIsCoarsePointer';
import { readNoteMetadataState } from '../../services/noteService';
import { readArchiveState } from '../../core/noteModel';
import { writeNoteBannerWarmCacheFile } from '../../core/noteBannerWarmCache';
import { NoteCardMoreMenu } from '../NoteCard/NoteCardMoreMenu';
import { NoteColorPickerModal } from '../NoteCard/NoteColorPickerModal';
import { NoteBannerPickerModal } from '../NoteCard/NoteBannerPickerModal';
import { useDismissNoteMorph } from '../Motion/noteEditorMorph';
import { hasDrawingContent } from '../NoteDocuments/markup/drawingPages';
import { DrawingCanvas, type DrawingCanvasControls } from './drawing/DrawingCanvas';
import { useDrawingMode } from './drawing/drawingMode';
import editorStyles from './Editors.module.css';
import styles from './drawing/DrawingEditor.module.css';

// A drawing note: the title and the note's own actions round the drawing canvas
// (drawing/DrawingCanvas.tsx), which is the PDF markup engine on blank pages. Excalidraw used to
// live here; a drawing made with it opens as an empty new drawing (see clearExcalidrawScene).

type DrawingEditorProps = {
	noteId: string;
	docId?: string | null;
	themeId: ThemeId;
	doc: Y.Doc;
	/** Unused since Excalidraw: no live cursors in drawings (drawings-on-markup-plan.md). */
	awareness?: Awareness | null;
	onClose: () => void;
	onSave: () => void | Promise<void>;
	onDelete?: ((noteId: string) => void | Promise<void>) | undefined;
	onToggleArchived?: (() => void) | undefined;
	onAddCollaborator?: (() => void) | undefined;
	onAddImage?: (() => void) | undefined;
	onAddReminder?: (() => void) | undefined;
	onAddToCollection?: (() => void) | undefined;
	onAddLabels?: (() => void) | undefined;
	onTogglePin?: (() => void) | undefined;
	readOnly?: boolean;
	isPendingNew?: boolean;
	userId?: string | null;
};

type AnchorRect = { top: number; left: number; width: number; height: number };

function useYTextValue(ytext: Y.Text): string {
	return useSyncExternalStore(
		(onStoreChange) => {
			const observer = (): void => onStoreChange();
			ytext.observe(observer);
			return () => ytext.unobserve(observer);
		},
		() => ytext.toString(),
		() => ytext.toString()
	);
}

function setYTextValue(ytext: Y.Text, value: string): void {
	const nextValue = String(value ?? '');
	if (ytext.toString() === nextValue) return;
	ytext.doc?.transact(() => {
		ytext.delete(0, ytext.length);
		if (nextValue.length > 0) {
			ytext.insert(0, nextValue);
		}
	});
}

/**
 * Excalidraw kept a drawing in `elements` (and its pictures, as data URLs, in `assets`). Nothing
 * reads those any more, and none of the drawings in them matter (Dax, 2026-12-12), so the first
 * editor to open one empties them and gives the space back. The title, colour, labels and the rest
 * of the note are untouched.
 */
function clearExcalidrawScene(doc: Y.Doc): void {
	const elements = doc.getArray('elements');
	const assets = doc.getMap('assets');
	if (elements.length === 0 && assets.size === 0) return;
	doc.transact(() => {
		if (elements.length > 0) elements.delete(0, elements.length);
		for (const key of Array.from(assets.keys())) assets.delete(key);
	});
}

export function DrawingEditor(props: DrawingEditorProps): React.JSX.Element {
	// Drawings don't take part in the card-to-editor grow (yet), but App starts one the moment a
	// note is selected, before it knows the note is a drawing. Put it away once this is up.
	useDismissNoteMorph(props.noteId);
	// The page pinches and scrolls inside itself; the app behind it must not.
	useBodyScrollLock(true, { disableTouchAction: false });
	const { t } = useI18n();
	const isCoarsePointer = useIsCoarsePointer();
	const readOnly = props.readOnly === true;
	const titleYText = useMemo(() => props.doc.getText('title'), [props.doc]);
	const title = useYTextValue(titleYText);
	const metadata = useMemo(() => props.doc.getMap<any>('metadata'), [props.doc]);
	const [isMoreMenuOpen, setIsMoreMenuOpen] = React.useState(false);
	const [moreMenuAnchorRect, setMoreMenuAnchorRect] = React.useState<AnchorRect | null>(null);
	const [isColorPickerOpen, setIsColorPickerOpen] = React.useState(false);
	const [isBannerPickerOpen, setIsBannerPickerOpen] = React.useState(false);
	const [drawingMode, setDrawingMode] = useDrawingMode(props.noteId);
	const advanced = drawingMode === 'advanced';
	// The canvas's Layers panel (for the header's Layers button), and closing with a phone sheet up.
	const canvasControlsRef = React.useRef<DrawingCanvasControls | null>(null);
	const [layersOpen, setLayersOpen] = React.useState(false);
	// Done and Cancel close the drawing, but not over the top of a phone sheet's Back entry: the
	// canvas takes the sheet and its entry away first (useSheetBackEntry.beforeLeave).
	const leaveThen = (leave: () => void | Promise<void>) => (): void => {
		const run = (): void => {
			void leave();
		};
		if (canvasControlsRef.current) canvasControlsRef.current.beforeLeave(run);
		else run();
	};

	React.useEffect(() => {
		if (!readOnly) clearExcalidrawScene(props.doc);
	}, [props.doc, readOnly]);

	// Anything drawn yet? A new drawing's Done waits for it (or a title).
	const markupsMap = useMemo(() => props.doc.getMap('markups'), [props.doc]);
	const hasContent = useSyncExternalStore(
		React.useCallback((onStoreChange: () => void) => {
			markupsMap.observe(onStoreChange);
			return () => markupsMap.unobserve(onStoreChange);
		}, [markupsMap]),
		() => hasDrawingContent(props.doc),
		() => hasDrawingContent(props.doc),
	);

	const colorToken = useSyncExternalStore(
		(onStoreChange) => {
			const metadataObserver = (): void => onStoreChange();
			metadata.observe(metadataObserver);
			const unsubscribePrefs = subscribeNoteColorPrefs(onStoreChange);
			return () => {
				metadata.unobserve(metadataObserver);
				unsubscribePrefs();
			};
		},
		() => readEffectiveNoteColorToken(metadata, getUserNoteColorToken(props.noteId), hasUserNoteColorPref(props.noteId)),
		() => readEffectiveNoteColorToken(metadata, getUserNoteColorToken(props.noteId), hasUserNoteColorPref(props.noteId))
	);
	// For the banner picker: what was chosen, and whether the card is showing a default instead.
	const { file: noteBannerFile, explicit: hasChosenBanner } = useChosenNoteBanner(props.noteId, metadata);
	const bannerDefaultsOn = useDefaultNoteBannersEnabled();
	const resolvedNoteColor = React.useMemo(
		() => (colorToken ? resolveThemeNoteColorModel(props.themeId).tokens[colorToken] : null),
		[colorToken, props.themeId]
	);
	// metadata and colorToken are in the deps only to read it again when either changes.
	const isPinned = React.useMemo(() => readNoteMetadataState(props.doc).isPinned, [props.doc, metadata, colorToken]);

	const handleSelectNoteColor = React.useCallback((token: Parameters<typeof saveUserNoteColorToken>[2]): void => {
		saveUserNoteColorToken(getDeviceId(), props.noteId, token);
		setIsColorPickerOpen(false);
	}, [props.noteId]);

	const closeMoreMenu = (): void => {
		setIsMoreMenuOpen(false);
		setMoreMenuAnchorRect(null);
	};
	/** A menu item: closes the menu, then does its thing. */
	const fromMenu = (action: (() => void) | undefined): (() => void) | undefined => (action ? () => {
		closeMoreMenu();
		action();
	} : undefined);
	const openMoreMenu = (event: React.MouseEvent<HTMLButtonElement>): void => {
		setMoreMenuAnchorRect(event.currentTarget.getBoundingClientRect().toJSON());
		setIsMoreMenuOpen(true);
	};

	// The note's colour is the header's; the page has its own (the fill bucket's, DrawingCanvas).
	// --note-editor-text is what the shared Cancel / Done buttons draw their words in.
	const headerStyle: React.CSSProperties | undefined = resolvedNoteColor ? {
		background: resolvedNoteColor.cardBackground,
		color: resolvedNoteColor.textColor,
		borderColor: resolvedNoteColor.borderColor,
		'--note-editor-text': resolvedNoteColor.textColor,
	} as React.CSSProperties : undefined;

	const iconButton = (label: string, icon: typeof faBell, onClick: (() => void) | undefined, extra?: { pressed?: boolean; desktopOnly?: boolean }): React.JSX.Element => (
		<button
			type="button"
			className={`${styles.iconButton}${extra?.desktopOnly ? ` ${styles.desktopOnly}` : ''}`}
			onClick={onClick}
			disabled={!onClick}
			aria-label={label}
			aria-pressed={extra?.pressed}
			title={isCoarsePointer ? undefined : label}
		>
			<FontAwesomeIcon icon={icon} />
		</button>
	);

	const content = (
		<div className={editorStyles.fullscreenOverlay} role="presentation">
			<section
				aria-label={title.trim() || t('note.untitled')}
				className={`${editorStyles.fullscreenEditor} ${styles.editor}`}
			>
				<header className={styles.header} style={headerStyle}>
					<input
						type="text"
						className={`${editorStyles.editorTitleInput} ${styles.title}`}
						value={title}
						placeholder={t('editors.titlePlaceholder')}
						readOnly={readOnly}
						onChange={(event) => setYTextValue(titleYText, event.target.value)}
					/>
					{/* Simple or Advanced tools, remembered per drawing on this device (drawingMode.ts). An icon on
					    a phone, where Cancel and Done share the header; the word joins it on a desktop. */}
					{readOnly ? null : (
						<button
							type="button"
							className={styles.modeButton}
							onClick={() => setDrawingMode(advanced ? 'simple' : 'advanced')}
							aria-pressed={advanced}
							aria-label={t('editors.drawingAdvancedTools')}
							title={isCoarsePointer ? undefined : t('editors.drawingAdvancedTools')}
						>
							<FontAwesomeIcon icon={faSliders} />
							{isCoarsePointer ? null : <span>{t('editors.drawingAdvanced')}</span>}
						</button>
					)}
					{/* Advanced: Layers, the stacked-layers button the PDF viewer has in its top bar. The tool
					    bar's layer chip opens the same panel. */}
					{advanced && !readOnly
						? iconButton(t('documents.markupTabLayers'), faLayerGroup, () => canvasControlsRef.current?.toggleLayers(), { pressed: layersOpen })
						: null}
					{/* Cancel and Done, the same buttons as every note editor (NoteEditor's renderEditorActions):
					    a new drawing can be cancelled (App throws it away) and offers Done once it has a title or
					    anything drawn, which is App's own keep-or-drop rule. An open drawing saves as you go. */}
					<div className={editorStyles.editorActions}>
						{props.isPendingNew ? (
							<button type="button" className={editorStyles.editorActionButton} onClick={leaveThen(props.onClose)}>
								{t('common.cancel')}
							</button>
						) : null}
						{!props.isPendingNew || title.trim().length > 0 || hasContent ? (
							<button
								type="button"
								className={`${editorStyles.editorActionButton} ${editorStyles.editorActionButtonPrimary}`}
								onClick={leaveThen(props.onSave)}
							>
								{t('common.done')}
							</button>
						) : null}
					</div>
					{!isCoarsePointer ? <span className={styles.divider} aria-hidden="true" /> : null}
					{iconButton(isPinned ? t('noteMenu.unpinNote') : t('noteMenu.pinNote'), faThumbtack, props.onTogglePin, { pressed: isPinned, desktopOnly: true })}
					{iconButton(t('noteMenu.addReminder'), faBell, props.onAddReminder, { desktopOnly: true })}
					{iconButton(t('noteMenu.addCollaborator'), faUserPlus, props.onAddCollaborator, { desktopOnly: true })}
					{iconButton(t('noteMenu.addLabel'), faTag, props.onAddLabels, { desktopOnly: true })}
					{/* The note's colour (the card's, not the page's: that's the fill bucket). Desktop only;
					    on a phone the header needs the room, and the card sets it from the grid. */}
					{iconButton(t('noteColors.dialogTitle'), faPalette, readOnly ? undefined : () => setIsColorPickerOpen(true), { desktopOnly: true })}
					<button
						type="button"
						className={styles.iconButton}
						aria-label={t('editors.dockAction')}
						title={isCoarsePointer ? undefined : t('editors.dockAction')}
						onClick={openMoreMenu}
					>
						<FontAwesomeIcon icon={faEllipsisVertical} />
					</button>
				</header>
				<DrawingCanvas
					noteId={props.noteId}
					doc={props.doc}
					readOnly={readOnly}
					userId={props.userId ?? null}
					isCoarsePointer={isCoarsePointer}
					advanced={advanced}
					controlsRef={canvasControlsRef}
					onLayersOpenChange={setLayersOpen}
				/>
			</section>
			{isMoreMenuOpen ? (
				<NoteCardMoreMenu
					noteType="text"
					showAddDrawing={false}
					showAddImage={false}
					anchorRect={moreMenuAnchorRect}
					isPinned={isPinned}
					onClose={closeMoreMenu}
					onTogglePin={fromMenu(props.onTogglePin)}
					onAddCollaborator={fromMenu(props.onAddCollaborator)}
					onAddImage={fromMenu(props.onAddImage)}
					onSelectBannerImage={fromMenu(readOnly ? undefined : () => setIsBannerPickerOpen(true))}
					onAddReminder={fromMenu(props.onAddReminder)}
					onAddToCollection={fromMenu(props.onAddToCollection)}
					onAddLabels={fromMenu(props.onAddLabels)}
					isArchived={readArchiveState(props.doc).archived}
					onToggleArchived={fromMenu(readOnly ? undefined : props.onToggleArchived)}
					isSharedWithMe={props.noteId.startsWith('shared-placement:')}
					onTrash={fromMenu(!readOnly && props.onDelete ? () => void props.onDelete?.(props.noteId) : undefined)}
				/>
			) : null}
			<NoteColorPickerModal
				isOpen={isColorPickerOpen}
				themeId={props.themeId}
				selectedToken={colorToken}
				onClose={() => setIsColorPickerOpen(false)}
				onSelect={handleSelectNoteColor}
			/>
			<NoteBannerPickerModal
				isOpen={isBannerPickerOpen}
				themeId={props.themeId}
				selectedFileName={noteBannerFile}
				showingDefault={bannerDefaultsOn && !hasChosenBanner}
				onClose={() => setIsBannerPickerOpen(false)}
				onSelect={(fileName) => {
					// Per-user, never into the note's shared metadata — see readEffectiveNoteBannerFile.
					saveUserNoteBannerFile(getDeviceId(), props.noteId, fileName);
					writeNoteBannerWarmCacheFile(props.noteId, fileName);
					setIsBannerPickerOpen(false);
				}}
			/>
		</div>
	);

	return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}
