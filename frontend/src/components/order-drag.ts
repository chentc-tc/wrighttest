export type OrderDropTarget = {
  targetId: string;
  placement: 'before' | 'after';
};

type Point = { x: number; y: number };

export type OrderDragLayout = {
  itemSelector: string;
  listSelector: string;
  idAttribute: string;
};

export const CHECK_ORDER_LAYOUT: OrderDragLayout = {
  itemSelector: 'tr[data-row-key]',
  listSelector: 'tbody',
  idAttribute: 'data-row-key'
};

export const STEP_ORDER_LAYOUT: OrderDragLayout = {
  itemSelector: '.wt-editor-step-card[data-step-index]',
  listSelector: '.wt-editor-step-list',
  idAttribute: 'data-step-index'
};

function createRowPreview(row: HTMLTableRowElement, wrapper: HTMLElement) {
  const preview = document.createElement('div');
  preview.className = wrapper.className;

  const surface = document.createElement('div');
  surface.className = 'ant-table';
  const table = document.createElement('table');
  const columns = document.createElement('colgroup');
  for (const cell of row.cells) {
    const column = document.createElement('col');
    column.style.width = `${cell.getBoundingClientRect().width}px`;
    columns.append(column);
  }

  const body = table.createTBody();
  body.className = 'ant-table-tbody';
  const copy = row.cloneNode(true) as HTMLTableRowElement;
  copy.removeAttribute('data-row-key');
  body.append(copy);
  table.prepend(columns);
  surface.append(table);
  preview.append(surface);
  return preview;
}

function createPreview(source: HTMLElement) {
  const tableWrapper = source.closest<HTMLElement>('.wt-project-checks-table');
  if (source instanceof HTMLTableRowElement && tableWrapper) {
    return createRowPreview(source, tableWrapper);
  }

  // Use the header as a preview so expanded step editors do not cover nearby drop targets.
  const preview = document.createElement('div');
  const card = source.cloneNode(false) as HTMLElement;
  const head = source.querySelector(':scope > .ant-card-head');
  card.removeAttribute('data-step-index');
  if (head) card.append(head.cloneNode(true));
  preview.append(card);
  return preview;
}

export function startOrderDrag(source: HTMLElement, start: Point, layout: OrderDragLayout) {
  const list = source.closest<HTMLElement>(layout.listSelector);
  if (!list) return null;

  // Compare against the original positions, including after neighboring items shift.
  const listTop = list.getBoundingClientRect().top;
  const items = Array.from(list.children).flatMap((element) => {
    if (!(element instanceof HTMLElement) || !element.matches(layout.itemSelector)) return [];
    const id = element.getAttribute(layout.idAttribute);
    if (!id) return [];
    const { top, height } = element.getBoundingClientRect();
    return [{ element, id, top: top - listTop, height }];
  });
  const sourceIndex = items.findIndex(({ element }) => element === source);
  if (sourceIndex < 0 || items.length < 2) return null;

  const sourceBounds = source.getBoundingClientRect();
  const sourceHeight = sourceBounds.height;
  const firstItem = items[0];
  const lastItem = items[items.length - 1];
  const itemGap = Math.max(0, items[1].top - firstItem.top - firstItem.height);
  const displacement = sourceHeight + itemGap;
  const grabOffset = { x: start.x - sourceBounds.left, y: start.y - sourceBounds.top };
  const others = items.filter(({ element }) => element !== source);
  const preview = createPreview(source);
  preview.classList.add('wt-order-preview');
  preview.inert = true;
  preview.setAttribute('aria-hidden', 'true');
  preview.querySelectorAll('[id]').forEach((element) => element.removeAttribute('id'));
  const gap = document.createElement('div');
  gap.className = 'wt-order-gap';
  gap.setAttribute('aria-hidden', 'true');
  preview.style.width = gap.style.width = `${sourceBounds.width}px`;
  gap.style.height = `${sourceHeight}px`;
  document.body.append(gap, preview);
  list.classList.add('wt-order-dragging');
  source.classList.add('wt-order-source');

  let point = start;
  let destination = sourceIndex;
  let frame = 0;

  const paint = () => {
    const bounds = list.getBoundingClientRect();
    const left = point.x - grabOffset.x;
    const top = point.y - grabOffset.y;
    preview.style.transform = `translate3d(${left}px, ${top}px, 0)`;

    const localY = point.y - bounds.top;
    const inside = point.x >= bounds.left && point.x <= bounds.right &&
      localY >= firstItem.top && localY <= lastItem.top + lastItem.height;
    const nextItem = inside ? others.findIndex((item) => localY < item.top + item.height / 2) : sourceIndex;
    const nextDestination = nextItem < 0 ? others.length : nextItem;
    if (nextDestination !== destination) {
      destination = nextDestination;
      items.forEach(({ element }, index) => {
        const movesDown = index >= destination && index < sourceIndex;
        const movesUp = index <= destination && index > sourceIndex;
        const offset = movesDown ? displacement : movesUp ? -displacement : 0;
        element.style.setProperty('--wt-order-offset', `${offset}px`);
      });
    }

    const item = items[destination];
    const gapTop = destination > sourceIndex ? item.top + item.height - sourceHeight : item.top;
    gap.hidden = !inside;
    gap.style.transform = `translate3d(${bounds.left}px, ${bounds.top + gapTop}px, 0)`;
    return bounds;
  };

  const schedule = () => {
    if (frame) return;
    frame = window.requestAnimationFrame(() => {
      frame = 0;
      const bounds = paint();
      if (point.x < bounds.left || point.x > bounds.right) return;
      const edge = 56;
      const delta = point.y < edge ? -12 : point.y > window.innerHeight - edge ? 12 : 0;
      if (!delta) return;
      const previousY = window.scrollY;
      window.scrollBy({ top: delta, behavior: 'instant' });
      if (window.scrollY !== previousY) schedule();
    });
  };

  const stopTracking = () => {
    window.cancelAnimationFrame(frame);
    frame = 0;
    window.removeEventListener('scroll', schedule, true);
  };
  window.addEventListener('scroll', schedule, true);
  paint();

  return {
    move(next: Point) {
      point = next;
      schedule();
    },
    finish(next: Point): OrderDropTarget | null {
      point = next;
      stopTracking();
      paint();
      if (destination === sourceIndex) return null;
      const placement = destination < sourceIndex ? 'before' : 'after';
      const anchor = items[destination];
      preview.style.transform = gap.style.transform;
      return { targetId: anchor.id, placement };
    },
    dispose() {
      stopTracking();
      list.classList.remove('wt-order-dragging');
      source.classList.remove('wt-order-source');
      items.forEach(({ element }) => element.style.removeProperty('--wt-order-offset'));
      preview.remove();
      gap.remove();
    }
  };
}
