import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faBell, faFileLines, faListCheck, faPenNib } from '@fortawesome/free-solid-svg-icons';
import { WorkspaceEncryptionIcon } from '../Workspaces/WorkspaceEncryptionIcon';

const POSITION_KEY_PREFIX = 'freemannotes.fabPosition.v1';

// SVG ring: 72×72 centered over a 56×56 FAB, circles at r=30
// Circumference: 2π × 30 ≈ 188.5
const RING_CIRC = 188.5;

interface FabPosition {
	// Fractions of (viewport dimension − 56px) so the saved position scales
	// naturally across orientation changes and different screen sizes.
	leftPct: number;
	topPct: number;
}

function loadFabPosition(userId: string | null, deviceId: string): FabPosition | null {
	if (!userId || typeof localStorage === 'undefined') return null;
	try {
		const raw = localStorage.getItem(`${POSITION_KEY_PREFIX}:${userId}::${deviceId}`);
		if (!raw) return null;
		const p = JSON.parse(raw) as unknown;
		if (
			p !== null &&
			typeof p === 'object' &&
			'leftPct' in p &&
			'topPct' in p &&
			typeof (p as Record<string, unknown>).leftPct === 'number' &&
			typeof (p as Record<string, unknown>).topPct === 'number'
		) {
			return p as FabPosition;
		}
	} catch { /* ignore bad data */ }
	return null;
}

function saveFabPosition(userId: string | null, deviceId: string, pos: FabPosition): void {
	if (!userId || typeof localStorage === 'undefined') return;
	try {
		localStorage.setItem(`${POSITION_KEY_PREFIX}:${userId}::${deviceId}`, JSON.stringify(pos));
	} catch { /* best effort */ }
}

function isCoarsePointerDevice(): boolean {
	return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(pointer: coarse)').matches);
}

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

function buildDirectionClasses(leftPct: number, topPct: number): string {
	const classes: string[] = [];
	if (topPct < 0.5) classes.push('opens-down');
	if (leftPct < 0.5) classes.push('aligns-left');
	return classes.join(' ');
}

export interface MobileFabWorkspace {
	id: string;
	name: string;
	/** Carries the workspace's Bubble view colour as `--bv-bubble-accent`, for the icon. */
	style?: React.CSSProperties;
	/** Encrypted or not: the folder icon's shape (it replaced the colour dot, and keeps its colour). */
	encrypted?: boolean;
	/** What a screen reader hears for the icon: "Encrypted" / "Not encrypted". */
	encryptionLabel?: string;
}

export interface MobileFabProps {
	isOpen: boolean;
	onToggle: () => void;
	onCreateReminder: () => void;
	onCreateText: () => void;
	onCreateChecklist: () => void;
	onCreateDrawing: () => void;
	fabIconSrc: string;
	userId: string | null;
	deviceId: string;
	t: (key: string) => string;
	/** Workspaces you can create notes in, current first, then most recently used. */
	workspaces?: readonly MobileFabWorkspace[];
	currentWorkspaceId?: string | null;
	onSelectWorkspace?: (workspaceId: string) => void;
}

// Where the workspace row sits. Always edge to edge; `near` is how far in from the button's side the
// first pill starts.
// - 'beside': level with the button, first pill just clear of it. Used when there's room.
// - 'line': its own full-width line just above the button (below it when the menu opens downward),
//   for when the button has been dragged toward the middle and the space beside it would only fit a
//   pill or two.
type WorkspaceRowPlacement = {
	mode: 'beside' | 'line';
	bottom: number | null;
	top: number | null;
	near: number;
	towardRight: boolean;
};

// The same "was that a tap or the start of a sideways scroll" threshold the media sheet uses.
const ROW_TAP_SLOP_PX = 10;
const ROW_GAP_PX = 10;
const ROW_EDGE_PX = 12;
// Room beside the button the row needs before it sits there: about two pills and the start of a
// third. Below that it moves onto a line of its own, where it gets the whole width.
const ROW_BESIDE_MIN_ROOM_PX = 240;
// Breathing room between the button and a row on its own line, and between the row and the menu.
const LINE_GAP_PX = 8;
const STACK_CLEARANCE_PX = 8;

export function MobileFab({
	isOpen,
	onToggle,
	onCreateReminder,
	onCreateText,
	onCreateChecklist,
	onCreateDrawing,
	fabIconSrc,
	userId,
	deviceId,
	t,
	workspaces,
	currentWorkspaceId,
	onSelectWorkspace,
}: MobileFabProps): React.ReactElement {
	const [savedPosition, setSavedPosition] = React.useState<FabPosition | null>(() =>
		loadFabPosition(userId, deviceId)
	);
	const [isDragging, setIsDragging] = React.useState(false);
	// 'charging': ring drawing (500ms long-press)
	// 'firing':   ring exploding (200ms after threshold reached)
	// 'idle':     no indicator
	const [longPressPhase, setLongPressPhase] = React.useState<'idle' | 'charging' | 'firing'>('idle');
	const [directionClasses, setDirectionClasses] = React.useState<string>(() => {
		const pos = loadFabPosition(userId, deviceId);
		return pos ? buildDirectionClasses(pos.leftPct, pos.topPct) : '';
	});

	const anchorRef = React.useRef<HTMLDivElement | null>(null);
	const fabButtonRef = React.useRef<HTMLButtonElement | null>(null);
	const longPressTimerRef = React.useRef<number | null>(null);
	// Timer to clear the 'firing' phase after its exit animation finishes
	const fireRingTimerRef = React.useRef<number | null>(null);
	const pointerOriginRef = React.useRef<{ x: number; y: number; pointerId: number } | null>(null);
	const dragActiveRef = React.useRef(false);
	// Set true after a drag ends; cleared at the start of the NEXT pointerdown so
	// the subsequent synthetic click is suppressed (mobile browsers fire click after
	// pointerup even after a long drag, but only if the pointer barely moved — if it
	// moved a lot the browser skips click, leaving this flag stale).
	const wasJustDraggingRef = React.useRef(false);

	const applyAnchorPosition = React.useCallback((leftPct: number, topPct: number): void => {
		const el = anchorRef.current;
		if (!el) return;
		el.style.left = `${Math.round(leftPct * Math.max(1, window.innerWidth - 56))}px`;
		el.style.top = `${Math.round(topPct * Math.max(1, window.innerHeight - 56))}px`;
	}, []);

	// Sync anchor inline style whenever the persisted position changes
	React.useEffect(() => {
		const el = anchorRef.current;
		if (!el) return;
		if (savedPosition) {
			applyAnchorPosition(savedPosition.leftPct, savedPosition.topPct);
		} else {
			el.style.left = '';
			el.style.top = '';
		}
	}, [savedPosition, applyAnchorPosition]);

	// Block global touchmove while long-pressing or dragging so the sidebar
	// swipe gesture cannot activate when the FAB is near the left screen edge.
	React.useEffect(() => {
		if (longPressPhase === 'idle' && !isDragging) return;
		const prevent = (e: TouchEvent): void => { e.preventDefault(); };
		document.addEventListener('touchmove', prevent, { passive: false, capture: true });
		return () => { document.removeEventListener('touchmove', prevent, { capture: true }); };
	}, [longPressPhase, isDragging]);

	const handlePointerDown = React.useCallback(
		(event: React.PointerEvent<HTMLButtonElement>): void => {
			// Clear any stale drag-suppression flag from the previous drag.
			// Bug: after dragging significantly, mobile browsers don't fire a click
			// event after pointerup, so wasJustDraggingRef never gets self-cleared.
			// Resetting it here ensures the next tap is always treated as a tap.
			wasJustDraggingRef.current = false;

			// Drag is a touch-only interaction — mouse long-press would feel wrong
			if (event.pointerType !== 'touch') return;
			// Don't let dragging start while the action stack is open
			if (isOpen) return;

			pointerOriginRef.current = { x: event.clientX, y: event.clientY, pointerId: event.pointerId };
			setLongPressPhase('charging');

			longPressTimerRef.current = window.setTimeout(() => {
				longPressTimerRef.current = null;
				dragActiveRef.current = true;
				setIsDragging(true);
				setLongPressPhase('firing');
				try { navigator.vibrate?.(22); } catch { /* ignore */ }

				if (fabButtonRef.current && pointerOriginRef.current) {
					try {
						fabButtonRef.current.setPointerCapture(pointerOriginRef.current.pointerId);
					} catch { /* ignore if pointer already released */ }
				}

				// Clear firing indicator after the CSS exit animation completes
				fireRingTimerRef.current = window.setTimeout(() => {
					setLongPressPhase('idle');
					fireRingTimerRef.current = null;
				}, 220);
			}, 500);
		},
		[isOpen]
	);

	const handlePointerMove = React.useCallback(
		(event: React.PointerEvent<HTMLButtonElement>): void => {
			if (!pointerOriginRef.current) return;

			const dx = event.clientX - pointerOriginRef.current.x;
			const dy = event.clientY - pointerOriginRef.current.y;

			if (!dragActiveRef.current) {
				// Cancel the long-press if the finger moved more than ~8px
				if (Math.hypot(dx, dy) > 8 && longPressTimerRef.current !== null) {
					clearTimeout(longPressTimerRef.current);
					longPressTimerRef.current = null;
					pointerOriginRef.current = null;
					setLongPressPhase('idle');
				}
				return;
			}

			// Update anchor position directly — no React re-render per frame
			const el = anchorRef.current;
			if (!el) return;
			const left = clamp(event.clientX - 28, 0, window.innerWidth - 56);
			const top = clamp(event.clientY - 28, 0, window.innerHeight - 56);
			el.style.left = `${left}px`;
			el.style.top = `${top}px`;

			const leftPct = left / Math.max(1, window.innerWidth - 56);
			const topPct = top / Math.max(1, window.innerHeight - 56);
			setDirectionClasses(buildDirectionClasses(leftPct, topPct));
		},
		[]
	);

	const handlePointerUp = React.useCallback(
		(_event: React.PointerEvent<HTMLButtonElement>): void => {
			if (longPressTimerRef.current !== null) {
				clearTimeout(longPressTimerRef.current);
				longPressTimerRef.current = null;
			}

			const wasDragging = dragActiveRef.current;
			dragActiveRef.current = false;
			pointerOriginRef.current = null;

			if (!wasDragging) {
				// Short tap — cancel any charging indicator
				setLongPressPhase('idle');
				return;
			}

			// Suppress the synthetic click that fires immediately after this pointerup
			wasJustDraggingRef.current = true;

			const el = anchorRef.current;
			if (el) {
				const left = parseFloat(el.style.left) || 0;
				const top = parseFloat(el.style.top) || 0;
				const newPos: FabPosition = {
					leftPct: clamp(left / Math.max(1, window.innerWidth - 56), 0, 1),
					topPct: clamp(top / Math.max(1, window.innerHeight - 56), 0, 1),
				};
				setSavedPosition(newPos);
				saveFabPosition(userId, deviceId, newPos);
				setDirectionClasses(buildDirectionClasses(newPos.leftPct, newPos.topPct));
			}

			setIsDragging(false);

			// Fire-ring timer may already have cleared the phase; ensure cleanup
			if (fireRingTimerRef.current !== null) {
				clearTimeout(fireRingTimerRef.current);
				fireRingTimerRef.current = null;
			}
			setLongPressPhase('idle');
		},
		[userId, deviceId]
	);

	const handlePointerCancel = React.useCallback((): void => {
		if (longPressTimerRef.current !== null) {
			clearTimeout(longPressTimerRef.current);
			longPressTimerRef.current = null;
		}
		if (fireRingTimerRef.current !== null) {
			clearTimeout(fireRingTimerRef.current);
			fireRingTimerRef.current = null;
		}
		dragActiveRef.current = false;
		pointerOriginRef.current = null;
		setLongPressPhase('idle');

		// Restore last saved position; if none, revert to CSS default
		const el = anchorRef.current;
		if (el) {
			if (savedPosition) {
				applyAnchorPosition(savedPosition.leftPct, savedPosition.topPct);
			} else {
				el.style.left = '';
				el.style.top = '';
			}
		}

		setIsDragging(false);
	}, [savedPosition, applyAnchorPosition]);

	// ── Workspace row ─────────────────────────────────────────────────────────
	// Tapping a pill switches workspace right away and leaves the menu open, so the next tap picks
	// the note type. The row's ORDER is frozen while the menu is open: the pill you tapped becomes
	// current where it stands instead of jumping to the front under your finger. The new order shows
	// the next time the menu opens.
	const showWorkspaceRow = isOpen && Boolean(onSelectWorkspace) && (workspaces?.length ?? 0) > 1;
	const frozenWorkspaceOrderRef = React.useRef<string[] | null>(null);
	if (!showWorkspaceRow) {
		frozenWorkspaceOrderRef.current = null;
	} else if (frozenWorkspaceOrderRef.current === null) {
		frozenWorkspaceOrderRef.current = (workspaces ?? []).map((workspace) => workspace.id);
	}
	const workspaceRow = React.useMemo(() => {
		if (!showWorkspaceRow) return [];
		const byId = new Map((workspaces ?? []).map((workspace) => [workspace.id, workspace] as const));
		const order = frozenWorkspaceOrderRef.current ?? [];
		// Anything that turned up while open goes on the end; anything that vanished drops out.
		const ordered = order.map((id) => byId.get(id)).filter((workspace): workspace is MobileFabWorkspace => Boolean(workspace));
		for (const workspace of workspaces ?? []) {
			if (!order.includes(workspace.id)) ordered.push(workspace);
		}
		return ordered;
	}, [showWorkspaceRow, workspaces]);

	// The button can be dragged anywhere, so the row is placed from where it actually is: level
	// with it, first pill just clear of it. The row itself runs edge to edge, UNDER the button, so a
	// pill scrolled back toward the button slides beneath it and fades out (the mask in layout.css)
	// instead of being chopped off in a straight line beside it, which read as a square box around
	// a round button.
	const [rowPlacement, setRowPlacement] = React.useState<WorkspaceRowPlacement | null>(null);
	const workspaceRowScrollRef = React.useRef<HTMLDivElement | null>(null);
	React.useLayoutEffect(() => {
		if (!showWorkspaceRow) {
			setRowPlacement(null);
			return;
		}
		const place = (): void => {
			const rect = fabButtonRef.current?.getBoundingClientRect();
			if (!rect) return;
			const towardRight = rect.left + rect.width / 2 < window.innerWidth / 2;
			const room = towardRight
				? window.innerWidth - rect.right - ROW_GAP_PX - ROW_EDGE_PX
				: rect.left - ROW_GAP_PX - ROW_EDGE_PX;
			if (room >= ROW_BESIDE_MIN_ROOM_PX) {
				setRowPlacement({
					mode: 'beside',
					bottom: Math.max(0, window.innerHeight - rect.bottom),
					top: null,
					near: Math.max(0, towardRight ? rect.right + ROW_GAP_PX : window.innerWidth - rect.left + ROW_GAP_PX),
					towardRight,
				});
				return;
			}
			// Same "which way does the menu open" the stack itself uses (buildDirectionClasses).
			const opensDown = anchorRef.current?.classList.contains('opens-down') ?? false;
			setRowPlacement({
				mode: 'line',
				bottom: opensDown ? null : Math.max(0, window.innerHeight - rect.top + LINE_GAP_PX),
				top: opensDown ? rect.bottom + LINE_GAP_PX : null,
				near: ROW_EDGE_PX,
				towardRight,
			});
		};
		place();
		window.addEventListener('resize', place);
		return () => window.removeEventListener('resize', place);
	}, [showWorkspaceRow]);
	// Start each opening scrolled to the pills nearest the button.
	React.useLayoutEffect(() => {
		if (rowPlacement && workspaceRowScrollRef.current) workspaceRowScrollRef.current.scrollLeft = 0;
	}, [rowPlacement]);

	// Keep the note types clear of the workspace row and its caption. Measured rather than worked
	// out, because what collides depends on where the button was dragged, how wide the menu is in
	// this language, and how long the caption is: "WORKSPACE" fits where "ESPACIO DE TRABAJO" may
	// not. A row on its own line always needs the menu moved; a row beside the button usually
	// doesn't, but its caption can clip the bottom note type when the menu opens toward the same side.
	// The menu moves only as far as it has to. Left alone while the menu closes, so it fades out
	// where it was instead of jumping back first.
	const workspaceCaptionRef = React.useRef<HTMLSpanElement | null>(null);
	React.useLayoutEffect(() => {
		const anchor = anchorRef.current;
		if (!anchor || !isOpen) return;
		anchor.style.removeProperty('--mobile-fab-stack-offset');
		if (!rowPlacement) return;
		const stack = anchor.querySelector<HTMLElement>('.mobile-fab-stack');
		if (!stack) return;
		const opensDown = anchor.classList.contains('opens-down');
		const stackRect = stack.getBoundingClientRect();
		let push = 0;
		for (const element of [workspaceCaptionRef.current, workspaceRowScrollRef.current]) {
			if (!element) continue;
			const rect = element.getBoundingClientRect();
			const overlapsHorizontally = Math.min(rect.right, stackRect.right) - Math.max(rect.left, stackRect.left) > 0;
			if (!overlapsHorizontally) continue;
			push = Math.max(push, opensDown
				? rect.bottom + STACK_CLEARANCE_PX - stackRect.top
				: stackRect.bottom - (rect.top - STACK_CLEARANCE_PX));
		}
		if (push <= 0) return;
		const computed = window.getComputedStyle(stack);
		const baseOffset = parseFloat(opensDown ? computed.top : computed.bottom) || 0;
		anchor.style.setProperty('--mobile-fab-stack-offset', `${Math.ceil(baseOffset + push)}px`);
	}, [isOpen, rowPlacement, workspaceRow.length]);

	// The row scrolls sideways, and Chrome on Android withholds the click for a tap that lands in a
	// sideways scroller: the media sheet's "first tap does nothing" bug (see CLAUDE.md, "Media Sheet:
	// Controls Must Not Depend on click"). Same fix as there: act on touchend when the finger barely
	// moved, and preventDefault so a late click from the browser cannot run it a second time. Mouse
	// and keyboard still come through onClick.
	const rowTouchStartRef = React.useRef<{ x: number; y: number } | null>(null);
	const handleRowTouchStart = React.useCallback((event: React.TouchEvent<HTMLDivElement>): void => {
		const touch = event.touches[0];
		rowTouchStartRef.current = touch ? { x: touch.clientX, y: touch.clientY } : null;
	}, []);
	const handleRowTouchEnd = React.useCallback((event: React.TouchEvent<HTMLDivElement>): void => {
		const start = rowTouchStartRef.current;
		rowTouchStartRef.current = null;
		const touch = event.changedTouches[0];
		if (!start || !touch) return;
		if (Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > ROW_TAP_SLOP_PX) return;
		const pill = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('button[data-workspace-id]');
		const workspaceId = pill?.dataset.workspaceId;
		if (event.cancelable) event.preventDefault();
		// A tap on the row's empty stretch is a tap outside the menu, same as the backdrop.
		if (!workspaceId) {
			onToggle();
			return;
		}
		onSelectWorkspace?.(workspaceId);
	}, [onSelectWorkspace, onToggle]);
	const handleRowClick = React.useCallback((event: React.MouseEvent<HTMLDivElement>): void => {
		if ((event.target as HTMLElement | null)?.closest('button[data-workspace-id]')) return;
		onToggle();
	}, [onToggle]);

	const anchorClass = [
		'mobile-fab-anchor',
		savedPosition ? 'has-custom-position' : '',
		isDragging ? 'is-dragging' : '',
		longPressPhase === 'charging' ? 'is-charging' : '',
		// is-firing must appear after is-dragging in the class string so that
		// when both are active simultaneously, CSS source-order gives is-firing
		// precedence on FAB transform during the ring's exit flash.
		longPressPhase === 'firing' ? 'is-firing' : '',
		directionClasses,
	].filter(Boolean).join(' ');

	return (
		<>
			{isOpen ? (
				<button
					type="button"
					className="mobile-fab-backdrop"
					onPointerUp={(event) => {
						if (event.pointerType !== 'touch' && !isCoarsePointerDevice()) return;
						if (event.cancelable) event.preventDefault();
						event.stopPropagation();
						onToggle();
					}}
					onClick={(event) => {
						if (event.defaultPrevented) return;
						onToggle();
					}}
					aria-label={t('app.closeQuickCreate')}
				/>
			) : null}
			{showWorkspaceRow && rowPlacement ? (
				<div
					className={`mobile-fab-workspaces${rowPlacement.towardRight ? ' runs-right' : ''}${rowPlacement.mode === 'line' ? ' is-line' : ''}`}
					style={{
						bottom: rowPlacement.bottom ?? undefined,
						top: rowPlacement.top ?? undefined,
						['--mobile-fab-row-near' as string]: `${rowPlacement.near}px`,
					} as React.CSSProperties}
				>
					<span ref={workspaceCaptionRef} className="mobile-fab-workspaces-caption" aria-hidden="true">{t('app.quickSwitchLabel')}</span>
					<div
						ref={workspaceRowScrollRef}
						className="mobile-fab-workspaces-row"
						role="group"
						aria-label={t('app.quickSwitchLabel')}
						onTouchStart={handleRowTouchStart}
						onTouchEnd={handleRowTouchEnd}
						onClick={handleRowClick}
					>
						{workspaceRow.map((workspace, index) => {
							const isCurrent = workspace.id === currentWorkspaceId;
							return (
								<button
									key={workspace.id}
									type="button"
									data-workspace-id={workspace.id}
									className={`mobile-fab-workspace${isCurrent ? ' is-current' : ''}`}
									style={{ ...workspace.style, ['--mobile-fab-workspace-index' as string]: index } as React.CSSProperties}
									aria-pressed={isCurrent}
									onClick={() => onSelectWorkspace?.(workspace.id)}
								>
									<WorkspaceEncryptionIcon encrypted={workspace.encrypted === true} label={workspace.encryptionLabel} size={15} inheritColor className="mobile-fab-workspace-icon" />
									<span className="mobile-fab-workspace-name">{workspace.name}</span>
								</button>
							);
						})}
					</div>
				</div>
			) : null}
			<div ref={anchorRef} className={anchorClass}>
				{/* Long-press ring indicator — drawn behind the stack and button */}
				<svg
					className="fab-press-ring"
					viewBox="0 0 72 72"
					aria-hidden="true"
				>
					{/* Wide glow layer draws slightly slower for a trailing-comet look */}
					<circle
						className="fab-press-glow"
						cx="36"
						cy="36"
						r="30"
						strokeDasharray={`${RING_CIRC} ${RING_CIRC}`}
						strokeDashoffset={RING_CIRC}
					/>
					{/* Sharp ring draws at the long-press threshold (500ms) */}
					<circle
						className="fab-press-circle"
						cx="36"
						cy="36"
						r="30"
						strokeDasharray={`${RING_CIRC} ${RING_CIRC}`}
						strokeDashoffset={RING_CIRC}
					/>
				</svg>
				<div className={`mobile-fab-stack mobile-fab-stack-anchored${isOpen ? ' is-open' : ''}`}>
					<button type="button" className="mobile-fab-action" onClick={onCreateReminder}>
						<FontAwesomeIcon icon={faBell} />
						{t('app.createQuickReminder')}
					</button>
					<button type="button" className="mobile-fab-action" onClick={onCreateText}>
						<FontAwesomeIcon icon={faFileLines} />
						{t('app.createNote')}
					</button>
					<button type="button" className="mobile-fab-action" onClick={onCreateChecklist}>
						<FontAwesomeIcon icon={faListCheck} />
						{t('app.createChecklist')}
					</button>
					<button type="button" className="mobile-fab-action" onClick={onCreateDrawing}>
						<FontAwesomeIcon icon={faPenNib} />
						{t('app.createDrawing')}
					</button>
				</div>
				<button
					ref={fabButtonRef}
					type="button"
					className={`mobile-fab mobile-fab-anchored${isOpen ? ' is-open' : ''}`}
					onPointerDown={handlePointerDown}
					onPointerMove={handlePointerMove}
					onPointerUp={handlePointerUp}
					onPointerCancel={handlePointerCancel}
					onContextMenu={(e) => { if (dragActiveRef.current) e.preventDefault(); }}
					onClick={(event) => {
						if (wasJustDraggingRef.current) {
							wasJustDraggingRef.current = false;
							event.preventDefault();
							return;
						}
						onToggle();
					}}
					aria-label={isOpen ? t('app.closeQuickCreate') : t('app.openQuickCreate')}
					title={isOpen ? t('app.closeQuickCreate') : t('app.openQuickCreate')}
				>
					<img aria-hidden="true" className="mobile-fab-icon" src={fabIconSrc} alt="" />
				</button>
			</div>
		</>
	);
}
