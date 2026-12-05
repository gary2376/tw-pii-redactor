export type QueueStatus = 'waiting' | 'detecting' | 'exporting' | 'review' | 'empty' | 'error' | 'downloaded' | 'failed';

/** How a detection run ended, as the queue shows it. */
export type DetectEnd = 'review' | 'empty' | 'error';

export const MAX_QUEUE = 20;

const LOADED: readonly QueueStatus[] = ['review', 'empty', 'error', 'downloaded'];

export const QUEUE_STATUS_LABEL: Record<QueueStatus, string> = {
  waiting: '等待處理',
  detecting: '辨識中',
  exporting: '下載中',
  review: '待確認',
  empty: '無偵測結果',
  error: '辨識失敗',
  downloaded: '已下載',
  failed: '無法讀取',
};

export interface QueueItem<F, S> {
  readonly id: number;
  readonly name: string;
  readonly file: F;
  status: QueueStatus;
  snapshot: S | null;
}

export class ImageQueue<F extends { name: string }, S> {
  private list: QueueItem<F, S>[] = [];
  private nextId = 1;
  private active: number | null = null;

  get items(): readonly QueueItem<F, S>[] {
    return this.list;
  }

  get activeId(): number | null {
    return this.active;
  }

  get(id: number): QueueItem<F, S> | undefined {
    return this.list.find((item) => item.id === id);
  }

  isBusy(): boolean {
    return this.list.some((item) => item.status === 'detecting' || item.status === 'exporting');
  }

  add(files: readonly F[]): { addedIds: number[]; dropped: number } {
    const room = Math.max(0, MAX_QUEUE - this.list.length);
    const accepted = files.slice(0, room);
    const addedIds = accepted.map((file) => {
      const id = this.nextId++;
      this.list.push({ id, name: file.name, file, status: 'waiting', snapshot: null });
      return id;
    });
    return { addedIds, dropped: files.length - accepted.length };
  }

  select(id: number): boolean {
    if (this.isBusy() || !this.get(id)) return false;
    this.active = id;
    return true;
  }

  loaded(id: number): void {
    const item = this.get(id);
    if (item && (item.status === 'waiting' || item.status === 'failed')) item.status = 'review';
  }

  fail(id: number): void {
    const item = this.get(id);
    if (item && item.status !== 'detecting' && item.status !== 'exporting') item.status = 'failed';
  }

  startDetect(): boolean {
    const item = this.idleActive();
    if (!item) return false;
    item.status = 'detecting';
    return true;
  }

  finishDetect(end: DetectEnd = 'review'): void {
    const item = this.list.find((candidate) => candidate.status === 'detecting');
    if (item) item.status = end;
  }

  /** A box added by hand makes an empty result worth reviewing. True when the label changed. */
  markEdited(id: number): boolean {
    const item = this.get(id);
    if (item?.status !== 'empty') return false;
    item.status = 'review';
    return true;
  }

  nextWaiting(): QueueItem<F, S> | undefined {
    return this.list.find((item) => item.status === 'waiting');
  }

  startExport(): number | null {
    const item = this.idleActive();
    if (!item) return null;
    item.status = 'exporting';
    return item.id;
  }

  finishExport(id: number, downloaded: boolean): void {
    const item = this.get(id);
    if (item?.status === 'exporting') item.status = downloaded ? 'downloaded' : 'review';
  }

  markDownloaded(id: number): void {
    const item = this.get(id);
    if (item && LOADED.includes(item.status)) item.status = 'downloaded';
  }

  private idleActive(): QueueItem<F, S> | undefined {
    const item = this.active === null ? undefined : this.get(this.active);
    if (this.isBusy() || !item || !LOADED.includes(item.status)) return undefined;
    return item;
  }

  saveSnapshot(id: number, snapshot: S): void {
    const item = this.get(id);
    if (item) item.snapshot = snapshot;
  }

  remove(id: number): boolean {
    const index = this.list.findIndex((item) => item.id === id);
    const item = this.list[index];
    if (!item || item.status === 'detecting' || item.status === 'exporting') return false;
    this.list.splice(index, 1);
    if (this.active === id) this.active = (this.list[index] ?? this.list[index - 1])?.id ?? null;
    return true;
  }
}
