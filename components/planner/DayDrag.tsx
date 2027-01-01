'use client';

import { Reorder, useDragControls } from 'framer-motion';
import type { DayDragKit, DayItemProps, DayListProps } from './day-drag-kit';

/** Список дней с перетаскиванием. Грузится через `useDayDragKit`, не импортом. */
function DragList({ values, onReorder, className, children }: DayListProps) {
  return <Reorder.Group axis="y" values={values} onReorder={onReorder} className={className}>{children}</Reorder.Group>;
}

function DragItem({ value, onDragEnd, children, ...rest }: DayItemProps) {
  const controls = useDragControls();
  return (
    <Reorder.Item value={value} dragControls={controls} dragListener={false} onDragEnd={() => onDragEnd?.()} {...rest}>
      {children((e) => controls.start(e))}
    </Reorder.Item>
  );
}

export const DRAG_DAY_KIT: DayDragKit = { List: DragList, Item: DragItem };
