import { TooltipGroup } from "./ThemedTooltip";
import { flushSync } from "react-dom";
import { revealControl } from "./RevealControl";
import * as React from "react";
import {
  Draggable,
  useKeyboardSensor,
  useMouseSensor,
  useTouchSensor,
  type Sensor,
  type DraggableProvided,
  type DroppableProvided,
} from "@hello-pangea/dnd";
import { TransitionGroup } from "react-transition-group";
import RemovalCollapse from "./RemovalCollapse";

type DragProps = Pick<
  React.ComponentProps<typeof Draggable>,
  "draggableId" | "index" | "isDragDisabled"
>;
type CollapseProps = Pick<
  React.ComponentProps<typeof RemovalCollapse>,
  "animate" | "in" | "onExited"
>;
type RowDragProps = Partial<DraggableProvided>;

type Props = DragProps &
  CollapseProps & {
    children: (
      provided: RowDragProps,
      snapshot: { isDragging: boolean },
    ) => React.ReactNode;
  };

/** Keep the row painted during exit while removing it from dispatch-order indexing immediately. */
export default function RemovableDraggable({
  animate,
  children,
  draggableId,
  index,
  in: present,
  isDragDisabled,
  onExited,
}: Props) {
  return (
    <RemovalCollapse animate={animate} in={present} onExited={onExited}>
      {present === false ? (
        children({}, { isDragging: false })
      ) : (
        <Draggable
          draggableId={draggableId}
          index={index}
          isDragDisabled={isDragDisabled}
          disableInteractiveElementBlocking
        >
          {(provided, snapshot) => {
            const draggableProps = {
              ...provided.draggableProps,
              "data-reorder-drop": snapshot.isDropAnimating || undefined,
            };
            return children({ ...provided, draggableProps }, snapshot);
          }}
        </Draggable>
      )}
    </RemovalCollapse>
  );
}

function DroppableList({
  children,
  label,
  provided,
}: {
  children: React.ReactElement[];
  label: string;
  provided: DroppableProvided;
}) {
  return (
    <TooltipGroup>
      <div
        {...provided.droppableProps}
        ref={provided.innerRef}
        role="list"
        aria-label={label}
      >
        {children}
        {provided.placeholder}
      </div>
    </TooltipGroup>
  );
}

/** Only the rows are transition children; the drag placeholder remains managed by DnD. */
export function RemovableDragList(
  props: React.ComponentProps<typeof DroppableList> & {
    childFactory?: (child: React.ReactElement) => React.ReactElement;
  },
) {
  return <TransitionGroup component={DroppableList} {...props} />;
}

// The keyboard sensor reads the row center before onBeforeCapture. Collapse
// details after acquiring the drag lock but before it takes that measurement,
// so the lifted row and the list use the same layout and scroll offset.
export function fleetDragSensors(collapse: () => void): Sensor[] {
  return [
    useMouseSensor,
    function useFleetKeyboardSensor(api) {
      const keyboard = React.useMemo<typeof api>(
        () => ({
          ...api,
          tryGetLock(...args) {
            const lock = api.tryGetLock(...args);
            if (lock) {
              flushSync(collapse);
              const grip = document.activeElement;
              if (grip instanceof HTMLElement) revealControl(grip);
            }
            return lock;
          },
        }),
        [api],
      );
      useKeyboardSensor(keyboard);
    },
    useTouchSensor,
  ];
}
