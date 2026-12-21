import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faGripVertical } from '@fortawesome/free-solid-svg-icons';
import {
	DragDropContext,
	Draggable,
	Droppable,
	type DraggableProvided,
	type DraggableStateSnapshot,
	type DroppableProvidedProps,
	type DropResult,
} from '@hello-pangea/dnd';
import styles from './AttachmentOrder.module.css';

/**
 * What a panel spreads onto one row so it can be dragged. With dragging off it's all empty, so a
 * panel renders the same markup either way and never needs two copies of its rows.
 */
export type AttachmentDragBindings = {
	ref?: (element: HTMLElement | null) => void;
	rootProps: Record<string, unknown>;
	/** Extra class for the row: room on the left for the grip. Empty with dragging off. */
	rowClassName: string;
	handle: React.ReactNode;
};

const NO_DRAG: AttachmentDragBindings = { rootProps: {}, rowClassName: '', handle: null };

type ContainerBindings = {
	ref?: (element: HTMLElement | null) => void;
	props: Partial<DroppableProvidedProps>;
	placeholder: React.ReactNode;
};

type Props = {
	enabled: boolean;
	droppableId: string;
	keys: readonly string[];
	handleLabel: string;
	onMove: (fromIndex: number, toIndex: number) => void;
	renderContainer: (container: ContainerBindings, children: React.ReactNode) => React.ReactElement;
	renderItem: (key: string, index: number, drag: AttachmentDragBindings) => React.ReactElement;
};

/**
 * A vertical attachment list that can be put in order by dragging each row's grip.
 *
 * Same library as checklist items, which already drags reliably on phones inside the editor.
 * The grip is a <span>, not a <button>, so the sheet's delegated touchend (which clicks the
 * nearest button) never fires it after a drag.
 *
 * The row being dragged is the real row, never a copy drawn elsewhere (renderClone). 1.44.0 used
 * a copy in <body>, and on a phone the first drag lifted the row and froze: while the copy is
 * showing, the library unmounts the original row, grip and all. A browser keeps sending a touch's
 * moves to the element the finger first landed on, and once that element has left the page those
 * moves never reach the library's window listeners. A mouse has no such stickiness, which is why
 * desktop was fine; the second try only worked because the finger then landed on the copy.
 *
 * Dragging the real row has its own catch. The library pins it with `position: fixed` at viewport
 * coordinates, but the media sheet and the desktop flyout both sit on a transform (and blur), and
 * any such ancestor makes `fixed` mean "fixed to that ancestor". So the row would be drawn off by
 * however far the sheet is from the top-left of the screen. `fixedToViewport` takes that offset
 * back out, read fresh on every render so it stays right while the list auto-scrolls.
 */

/** The nearest ancestor that captures `position: fixed`, or null when the viewport really is in charge. */
function findFixedContainingBlock(start: Element | null): HTMLElement | null {
	for (let element = start?.parentElement ?? null; element && element !== document.documentElement; element = element.parentElement) {
		const style = window.getComputedStyle(element);
		const willChange = style.willChange || '';
		const contain = style.contain || '';
		const backdrop = style.backdropFilter || (style as CSSStyleDeclaration & { webkitBackdropFilter?: string }).webkitBackdropFilter || 'none';
		if (
			(style.transform && style.transform !== 'none')
			|| (style.perspective && style.perspective !== 'none')
			|| (style.filter && style.filter !== 'none')
			|| (backdrop && backdrop !== 'none')
			|| /transform|perspective|filter/.test(willChange)
			|| /paint|layout|strict|content/.test(contain)
		) {
			return element;
		}
	}
	return null;
}

function fixedToViewport(style: React.CSSProperties | undefined, containingBlock: HTMLElement | null): React.CSSProperties | undefined {
	if (!style || style.position !== 'fixed' || !containingBlock) return style;
	const rect = containingBlock.getBoundingClientRect();
	const offsetTop = rect.top + containingBlock.clientTop - containingBlock.scrollTop;
	const offsetLeft = rect.left + containingBlock.clientLeft - containingBlock.scrollLeft;
	return {
		...style,
		top: typeof style.top === 'number' ? style.top - offsetTop : style.top,
		left: typeof style.left === 'number' ? style.left - offsetLeft : style.left,
	};
}

export function ReorderableAttachmentList(props: Props): React.JSX.Element {
	const { enabled, keys, onMove } = props;
	const containerRef = React.useRef<HTMLElement | null>(null);
	const containingBlockRef = React.useRef<HTMLElement | null>(null);
	const handleBeforeCapture = React.useCallback(() => {
		// Found once per drag, before the library measures anything: the sheet doesn't change
		// what it's nested in mid-drag, and getComputedStyle up the tree on every move would be waste.
		containingBlockRef.current = findFixedContainingBlock(containerRef.current);
	}, []);
	const handleDragEnd = React.useCallback((result: DropResult) => {
		if (!result.destination) return;
		if (result.destination.index === result.source.index) return;
		onMove(result.source.index, result.destination.index);
	}, [onMove]);

	if (!enabled) {
		return props.renderContainer(
			{ props: {}, placeholder: null },
			keys.map((key, index) => (
				<React.Fragment key={key}>{props.renderItem(key, index, NO_DRAG)}</React.Fragment>
			)),
		);
	}

	const bindingsFor = (provided: DraggableProvided, snapshot: DraggableStateSnapshot): AttachmentDragBindings => ({
		ref: provided.innerRef,
		rootProps: {
			...provided.draggableProps,
			style: fixedToViewport(provided.draggableProps.style as React.CSSProperties | undefined, containingBlockRef.current),
		},
		rowClassName: `${styles.reorderRow}${snapshot.isDragging ? ` ${styles.reorderRowDragging}` : ''}`,
		handle: (
			<span
				{...provided.dragHandleProps}
				className={styles.reorderHandle}
				aria-label={props.handleLabel}
				title={props.handleLabel}
			>
				<FontAwesomeIcon icon={faGripVertical} />
			</span>
		),
	});

	return (
		<DragDropContext onBeforeCapture={handleBeforeCapture} onDragEnd={handleDragEnd}>
			<Droppable droppableId={props.droppableId}>
				{(droppable) => props.renderContainer(
					{
						ref: (element) => {
							containerRef.current = element;
							droppable.innerRef(element);
						},
						props: droppable.droppableProps,
						placeholder: droppable.placeholder,
					},
					keys.map((key, index) => (
						<Draggable key={key} draggableId={key} index={index}>
							{(provided, snapshot) => props.renderItem(key, index, bindingsFor(provided, snapshot))}
						</Draggable>
					)),
				)}
			</Droppable>
		</DragDropContext>
	);
}
