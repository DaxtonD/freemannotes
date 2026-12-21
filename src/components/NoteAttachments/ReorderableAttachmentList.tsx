import React from 'react';
import { createPortal } from 'react-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faGripVertical } from '@fortawesome/free-solid-svg-icons';
import {
	DragDropContext,
	Draggable,
	Droppable,
	type DraggableProvided,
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
 * The row being dragged is drawn into <body> (renderClone): the media sheet slides on a CSS
 * transform, and a transformed ancestor turns the library's `position: fixed` into "fixed to the
 * sheet", which puts the dragged row in the wrong place. The grip is a <span>, not a <button>, so
 * the sheet's delegated touchend (which clicks the nearest button) never fires it after a drag.
 */
export function ReorderableAttachmentList(props: Props): React.JSX.Element {
	const { enabled, keys, onMove } = props;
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

	const bindingsFor = (provided: DraggableProvided, cloned: boolean): AttachmentDragBindings => ({
		ref: provided.innerRef,
		rootProps: {
			...provided.draggableProps,
			style: cloned
				// Above the editor overlay and the sheet, wherever they sit in the stacking order.
				? { ...provided.draggableProps.style, zIndex: 2147483000 }
				: provided.draggableProps.style,
		},
		rowClassName: `${styles.reorderRow}${cloned ? ` ${styles.reorderRowDragging}` : ''}`,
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
		<DragDropContext onDragEnd={handleDragEnd}>
			<Droppable
				droppableId={props.droppableId}
				renderClone={(provided, _snapshot, rubric) => {
					const key = keys[rubric.source.index];
					if (key === undefined || typeof document === 'undefined') return <div ref={provided.innerRef} {...provided.draggableProps} />;
					return createPortal(props.renderItem(key, rubric.source.index, bindingsFor(provided, true)), document.body);
				}}
			>
				{(droppable) => props.renderContainer(
					{ ref: droppable.innerRef, props: droppable.droppableProps, placeholder: droppable.placeholder },
					keys.map((key, index) => (
						<Draggable key={key} draggableId={key} index={index}>
							{(provided) => props.renderItem(key, index, bindingsFor(provided, false))}
						</Draggable>
					)),
				)}
			</Droppable>
		</DragDropContext>
	);
}
