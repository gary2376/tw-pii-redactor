import { QUEUE_STATUS_LABEL, type ImageQueue } from './image-queue.ts';

export interface QueueViewElements {
  region: HTMLElement;
  list: HTMLOListElement;
}

export function renderQueue(
  queue: ImageQueue<File, unknown>,
  { region, list }: QueueViewElements,
  onOpen: (id: number) => void,
  onRemove: (id: number) => void,
): void {
  region.hidden = queue.items.length === 0;
  list.replaceChildren();
  queue.items.forEach((item, index) => {
    const row = document.createElement('li');
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'queue-open';
    open.setAttribute('aria-current', String(item.id === queue.activeId));
    open.textContent = `${index + 1}. ${item.name}：${QUEUE_STATUS_LABEL[item.status]}`;
    open.addEventListener('click', () => onOpen(item.id));
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'secondary-button queue-remove';
    remove.textContent = '移除';
    remove.setAttribute('aria-label', `從清單移除 ${item.name}`);
    remove.addEventListener('click', () => onRemove(item.id));
    row.append(open, remove);
    list.append(row);
  });
}
