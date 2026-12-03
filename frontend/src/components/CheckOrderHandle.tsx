import { useRef, type PointerEvent } from 'react';
import { HolderOutlined } from '@ant-design/icons';
import { Button } from 'antd';
import { useTranslation } from 'react-i18next';

export type CheckDropTarget = {
  targetCheckId: string;
  placement: 'before' | 'after';
};

export type CheckDragState = {
  checkId: string;
  target: CheckDropTarget | null;
};

type CheckOrderHandleProps = {
  checkId: string;
  checkName: string;
  disabled: boolean;
  onDragChange: (drag: CheckDragState | null) => void;
  onMove: (target: CheckDropTarget) => void;
  onMoveByStep: (direction: -1 | 1) => Promise<void>;
};

function findDropTarget(event: PointerEvent, checkId: string): CheckDropTarget | null {
  const row = document.elementFromPoint(event.clientX, event.clientY)
    ?.closest<HTMLTableRowElement>('.wt-project-checks-table tr[data-row-key]');
  const targetCheckId = row?.dataset.rowKey;
  if (!row || !targetCheckId || targetCheckId === checkId) return null;
  const { top, height } = row.getBoundingClientRect();
  return {
    targetCheckId,
    placement: event.clientY < top + height / 2 ? 'before' : 'after'
  };
}

export default function CheckOrderHandle({
  checkId, checkName, disabled, onDragChange, onMove, onMoveByStep
}: CheckOrderHandleProps) {
  const { t } = useTranslation();
  const activePointer = useRef<number | null>(null);

  const cancel = () => {
    if (activePointer.current === null) return;
    activePointer.current = null;
    onDragChange(null);
  };

  return (
    <Button
      type="text"
      size="small"
      className="wt-check-order-handle"
      icon={<HolderOutlined />}
      aria-label={t('project.moveCheck', { name: checkName })}
      aria-keyshortcuts="ArrowUp ArrowDown"
      title={t('project.checkOrderHelp')}
      aria-disabled={disabled}
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => {
        if (disabled || !event.isPrimary || event.button !== 0) return;
        activePointer.current = event.pointerId;
        event.currentTarget.setPointerCapture(event.pointerId);
        onDragChange({ checkId, target: null });
      }}
      onPointerMove={(event) => {
        if (activePointer.current !== event.pointerId) return;
        onDragChange({ checkId, target: findDropTarget(event, checkId) });
      }}
      onPointerUp={(event) => {
        if (activePointer.current !== event.pointerId) return;
        const target = findDropTarget(event, checkId);
        cancel();
        if (target) onMove(target);
      }}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
        event.preventDefault();
        if (disabled) return;
        const handle = event.currentTarget;
        void onMoveByStep(event.key === 'ArrowUp' ? -1 : 1)
          .then(() => handle.focus({ preventScroll: true }));
      }}
    />
  );
}
