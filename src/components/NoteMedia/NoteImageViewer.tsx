import React from 'react';
import { createPortal } from 'react-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowLeft, faChevronLeft, faChevronRight, faImage, faXmark } from '@fortawesome/free-solid-svg-icons';
import { useI18n } from '../../core/i18n';
import { useBodyScrollLock } from '../../core/useBodyScrollLock';
import { useImageZoomGestures } from './useImageZoomGestures';
import { useResolvedNoteImageSource } from './useResolvedNoteImageSource';
import styles from './NoteImageViewer.module.css';

type NoteImageViewerProps = {
	src: string;
	thumbnailUrl?: string | null;
	fallbackThumbnailBlob?: Blob | null;
	title: string;
	subtitle?: string | null;
	/**
	 * A line over the bottom of the picture: the text a search found in it, with the match marked,
	 * when the picture was opened from search. Display only; gestures pass straight through it.
	 */
	caption?: React.ReactNode;
	onClose: () => void;
	hasPrevious?: boolean;
	hasNext?: boolean;
	onPrevious?: (() => void) | undefined;
	onNext?: (() => void) | undefined;
};

const IMAGE_VIEWER_BODY_FLAG = 'freemannotesNoteImageViewerOpen';

export function NoteImageViewer(props: NoteImageViewerProps): React.JSX.Element {
	const { t } = useI18n();
	const resolvedImage = useResolvedNoteImageSource({
		fullUrl: props.src,
		thumbnailUrl: props.thumbnailUrl || null,
		offlineThumbnailBlob: props.fallbackThumbnailBlob || null,
		mode: 'viewer',
	});
	const [transitionDirection, setTransitionDirection] = React.useState<'next' | 'previous' | null>(null);
	const [isCoarsePointer, setIsCoarsePointer] = React.useState(() => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches);
	const openedAtRef = React.useRef(typeof performance !== 'undefined' ? performance.now() : Date.now());
	const historyTokenRef = React.useRef(`note-image-viewer:${Math.random().toString(36).slice(2, 10)}`);
	const pendingHistoryCleanupRef = React.useRef<number | null>(null);
	// Delay transition-direction application until the image source actually changes
	// so swipe navigation never briefly replays the previous image frame.
	const pendingTransitionDirectionRef = React.useRef<'next' | 'previous' | null>(null);
	const transitionResetTimerRef = React.useRef<number | null>(null);
	const stageRef = React.useRef<HTMLDivElement | null>(null);
	const imageRef = React.useRef<HTMLImageElement | null>(null);
	const onCloseRef = React.useRef(props.onClose);
	const onPreviousRef = React.useRef(props.onPrevious);
	const onNextRef = React.useRef(props.onNext);

	useBodyScrollLock(true);

	React.useEffect(() => {
		onCloseRef.current = props.onClose;
		onPreviousRef.current = props.onPrevious;
		onNextRef.current = props.onNext;
	}, [props.onClose, props.onNext, props.onPrevious]);

	React.useEffect(() => {
		if (typeof window === 'undefined') return;
		const media = window.matchMedia('(pointer: coarse)');
		const update = (): void => setIsCoarsePointer(media.matches);
		update();
		media.addEventListener?.('change', update);
		return () => media.removeEventListener?.('change', update);
	}, []);

	// (Zoom and pan reset themselves on a new picture: useImageZoomGestures, keyed on src.)
	React.useEffect(() => {
		const nextDirection = pendingTransitionDirectionRef.current;
		pendingTransitionDirectionRef.current = null;
		if (transitionResetTimerRef.current !== null) {
			window.clearTimeout(transitionResetTimerRef.current);
			transitionResetTimerRef.current = null;
		}
		if (nextDirection) {
			setTransitionDirection(nextDirection);
			transitionResetTimerRef.current = window.setTimeout(() => {
				transitionResetTimerRef.current = null;
				setTransitionDirection(null);
			}, 220);
			return;
		}
		setTransitionDirection(null);
	}, [props.src]);

	React.useEffect(() => {
		return () => {
			if (transitionResetTimerRef.current !== null) {
				window.clearTimeout(transitionResetTimerRef.current);
				transitionResetTimerRef.current = null;
			}
		};
	}, []);

	React.useEffect(() => {
		if (typeof document === 'undefined') return;
		document.body.dataset[IMAGE_VIEWER_BODY_FLAG] = 'true';
		return () => {
			delete document.body.dataset[IMAGE_VIEWER_BODY_FLAG];
		};
	}, []);

	React.useEffect(() => {
		if (!isCoarsePointer || typeof window === 'undefined') return;
		if (pendingHistoryCleanupRef.current != null) {
			window.clearTimeout(pendingHistoryCleanupRef.current);
			pendingHistoryCleanupRef.current = null;
		}
		let active = true;
		let didPush = false;
		const token = historyTokenRef.current;
		const onPopState = (): void => {
			if (!active) return;
			onCloseRef.current();
		};
		window.addEventListener('popstate', onPopState);
		const currentState = window.history.state as { __noteImageViewer?: string } | null;
		// Push a viewer-specific history token so mobile Back dismisses the image
		// overlay first without forcing the parent media sheet or editor to close.
		if (currentState?.__noteImageViewer !== token) {
			window.history.pushState({ __noteImageViewer: token }, '');
			didPush = true;
		}
		return () => {
			active = false;
			window.removeEventListener('popstate', onPopState);
			if (!didPush) return;
			pendingHistoryCleanupRef.current = window.setTimeout(() => {
				pendingHistoryCleanupRef.current = null;
				const state = window.history.state as { __noteImageViewer?: string } | null;
				if (state?.__noteImageViewer === token) {
					window.history.back();
				}
			}, 0);
		};
		}, [isCoarsePointer]);

	React.useEffect(() => () => {
		if (typeof window === 'undefined') return;
		if (pendingHistoryCleanupRef.current != null) {
			window.clearTimeout(pendingHistoryCleanupRef.current);
			pendingHistoryCleanupRef.current = null;
		}
	}, []);

	const requestClose = React.useCallback(() => {
		if (isCoarsePointer && typeof window !== 'undefined' && window.history.state && (window.history.state as { __noteImageViewer?: string }).__noteImageViewer === historyTokenRef.current) {
			window.history.back();
			return;
		}
		onCloseRef.current();
	}, [isCoarsePointer]);

	const handlePrevious = React.useCallback(() => {
		pendingTransitionDirectionRef.current = 'previous';
		onPreviousRef.current?.();
	}, []);
	const handleNext = React.useCallback(() => {
		pendingTransitionDirectionRef.current = 'next';
		onNextRef.current?.();
	}, []);

	// Pinch, pan, flick, swipe between pictures, double tap, wheel: see useImageZoomGestures.
	const { handlers: gestureHandlers, dragging } = useImageZoomGestures({
		stageRef,
		imageRef,
		resetKey: props.src,
		hasNext: Boolean(props.hasNext && props.onNext),
		hasPrevious: Boolean(props.hasPrevious && props.onPrevious),
		onNext: handleNext,
		onPrevious: handlePrevious,
	});

	React.useEffect(() => {
		const onKeyDown = (event: KeyboardEvent): void => {
			if (event.key === 'Escape') requestClose();
			if (event.key === 'ArrowLeft') {
				handlePrevious();
			}
			if (event.key === 'ArrowRight') {
				handleNext();
			}
		};
		window.addEventListener('keydown', onKeyDown);
		return () => window.removeEventListener('keydown', onKeyDown);
	}, [handleNext, handlePrevious, requestClose]);

	const handleBackdropClick = React.useCallback(() => {
		const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
		if (now - openedAtRef.current < 140) return;
		requestClose();
	}, [requestClose]);

	const content = (
		<div className={styles.backdrop} role="presentation" onClick={handleBackdropClick}>
			<section className={styles.viewer} role="dialog" aria-modal="true" aria-label={props.title} onClick={(event) => event.stopPropagation()}>
				<div
					ref={stageRef}
					className={`${styles.stage}${dragging ? ` ${styles.stageDragging}` : ''}`}
					{...gestureHandlers}
					onTouchStart={(event) => event.stopPropagation()}
					onTouchMove={(event) => event.stopPropagation()}
					onTouchEnd={(event) => event.stopPropagation()}
				>
					<div className={styles.overlay}>
						<div className={styles.headerGroup}>
							<button type="button" className={styles.button} onClick={requestClose}>
								<FontAwesomeIcon icon={faArrowLeft} />
								<span>{t('common.back')}</span>
							</button>
							<div className={styles.titleWrap}>
								<h2 className={styles.title}>{props.title}</h2>
								{props.subtitle ? <p className={styles.subtitle}>{props.subtitle}</p> : null}
							</div>
						</div>
						{/* Top-right slot: a plain Close button, matching where every other
						    modal in the app puts its "X" — this used to be a Delete button
						    here, and users kept hitting it by habit reaching for close.
						    Deleting an image is still available from the media panel;
						    it doesn't need a second, easy-to-misclick entry point here. */}
						<div className={styles.toolbar}>
							<button type="button" className={styles.button} onClick={requestClose} aria-label={t('common.close')} title={t('common.close')}>
								<FontAwesomeIcon icon={faXmark} />
							</button>
						</div>
					</div>

					<div
						key={props.src}
						className={`${styles.imageFrame}${transitionDirection === 'next' ? ` ${styles.imageFrameSwapNext}` : transitionDirection === 'previous' ? ` ${styles.imageFrameSwapPrevious}` : ''}`}
					>
						{resolvedImage.src ? (
							<img
								ref={imageRef}
								src={resolvedImage.src}
								alt={props.title}
								className={styles.image}
								draggable={false}
								onLoad={resolvedImage.onImageLoad}
								onError={resolvedImage.fallbackToOfflinePreview}
								// No `style`: the transform is written by useImageZoomGestures, frame by frame,
								// and React must not own it or a re-render would snap the picture back.
							/>
						) : (
							<div className={styles.placeholder}>
								<FontAwesomeIcon icon={faImage} />
								<span>{t('media.imageUnavailableOffline')}</span>
							</div>
						)}
					</div>
					{props.caption ? <div className={styles.caption}>{props.caption}</div> : null}
					{props.hasPrevious ? (
						<button type="button" className={`${styles.navButton} ${styles.navButtonPrev}`} onClick={handlePrevious} aria-label={t('common.previous')}>
							<FontAwesomeIcon icon={faChevronLeft} />
						</button>
					) : null}
					{props.hasNext ? (
						<button type="button" className={`${styles.navButton} ${styles.navButtonNext}`} onClick={handleNext} aria-label={t('common.next')}>
							<FontAwesomeIcon icon={faChevronRight} />
						</button>
					) : null}
				</div>
			</section>
		</div>
	);

	return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}