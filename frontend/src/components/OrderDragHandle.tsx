import { useEffect, useRef } from 'react';
import { HolderOutlined } from '@ant-design/icons';
import { Button } from 'antd';
import { startOrderDrag, type OrderDragLayout, type OrderDropTarget } from './order-drag';

type OrderDragHandleProps = {
  label: string;
  help: string;
  layout: OrderDragLayout;
  disabled: boolean;
  onMove: (target: OrderDropTarget) => void | Promise<void>;
  onMoveByStep: (direction: -1 | 1) => void | Promise<void>;
};

type DragPreview = NonNullable<ReturnType<typeof startOrderDrag>>;

export default function OrderDragHandle({
  label, help, layout, disabled, onMove, onMoveByStep
}: OrderDragHandleProps) {
  const gesture = useRef<{
    pointerId: number;
    item: HTMLElement;
    start: { x: number; y: number };
    preview?: DragPreview | null;
  } | null>(null);
  const settling = useRef<DragPreview | null>(null);

  const cancel = () => {
    gesture.current?.preview?.dispose();
    gesture.current = null;
  };

  useEffect(() => () => {
    gesture.current?.preview?.dispose();
    settling.current?.dispose();
  }, []);

  return (
    <Button
      type="text"
      size="small"
      className="wt-order-handle"
      icon={<HolderOutlined />}
      aria-label={label}
      aria-keyshortcuts="ArrowUp ArrowDown"
      title={help}
      aria-disabled={disabled}
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => {
        if (disabled || !event.isPrimary || event.button !== 0) return;
        const item = event.currentTarget.closest<HTMLElement>(layout.itemSelector);
        if (!item) return;
        gesture.current = { pointerId: event.pointerId, item, start: { x: event.clientX, y: event.clientY } };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const active = gesture.current;
        if (active?.pointerId !== event.pointerId) return;
        const point = { x: event.clientX, y: event.clientY };
        if (!active.preview && Math.hypot(point.x - active.start.x, point.y - active.start.y) < 4) return;
        active.preview ??= startOrderDrag(active.item, active.start, layout);
        active.preview?.move(point);
      }}
      onPointerUp={(event) => {
        const active = gesture.current;
        if (active?.pointerId !== event.pointerId) return;
        gesture.current = null;
        const preview = active.preview;
        if (!preview) return;
        const target = preview.finish({ x: event.clientX, y: event.clientY });
        if (!target) {
          preview.dispose();
          return;
        }
        settling.current = preview;
        void Promise.resolve(onMove(target)).finally(() => {
          preview.dispose();
          settling.current = null;
        });
      }}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && gesture.current) {
          event.preventDefault();
          cancel();
          return;
        }
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
        event.preventDefault();
        if (disabled) return;
        const handle = event.currentTarget;
        void Promise.resolve(onMoveByStep(event.key === 'ArrowUp' ? -1 : 1))
          .then(() => handle.focus({ preventScroll: true }));
      }}
    />
  );
}
