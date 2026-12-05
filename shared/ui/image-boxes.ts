import type { AutomaticBox, Box, IdentifiedBox, Size } from './mask.ts';

export interface BoxSnapshot {
  boxes: IdentifiedBox[];
  nextBoxId: number;
}

export type AutomaticDraft = Omit<AutomaticBox, 'id'>;

export interface GeometryFields {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface UndoEntry {
  boxes: IdentifiedBox[];
  selectedId: number | null;
}

const UNDO_LIMIT = 50;
const MIN_DRAWN_SIZE = 2;

function cloneBoxes(boxes: readonly IdentifiedBox[]): IdentifiedBox[] {
  return boxes.map((box) => ({ ...box }));
}

/** The boxes of one image in original-image pixels, with selection and undo. No DOM. */
export class BoxEditor {
  private list: IdentifiedBox[] = [];
  private selection: number | null = null;
  private nextId = 1;
  private undoStack: UndoEntry[] = [];
  private redoStack: UndoEntry[] = [];
  private image: Size = { width: 1, height: 1 };

  get boxes(): readonly IdentifiedBox[] {
    return this.list;
  }

  get selectedId(): number | null {
    return this.selection;
  }

  get selected(): IdentifiedBox | undefined {
    return this.list.find((box) => box.id === this.selection);
  }

  get imageSize(): Size {
    return this.image;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  get enabledBoxes(): IdentifiedBox[] {
    return this.list.filter((box) => box.enabled);
  }

  get faceBoxCount(): number {
    return this.list.filter((box) => box.source === 'automatic' && box.detectedBy === 'face').length;
  }

  snapshot(): BoxSnapshot {
    return { boxes: cloneBoxes(this.list), nextBoxId: this.nextId };
  }

  load(image: Size, snapshot: BoxSnapshot | null): void {
    this.image = image;
    this.list = snapshot ? cloneBoxes(snapshot.boxes) : [];
    this.nextId = snapshot?.nextBoxId ?? 1;
    this.selection = null;
    this.undoStack = [];
    this.redoStack = [];
  }

  clear(): void {
    this.load({ width: 1, height: 1 }, null);
  }

  select(id: number | null): void {
    this.selection = id;
  }

  /** The topmost box under a point in original-image pixels. */
  hit(point: { x: number; y: number }): number | null {
    for (let index = this.list.length - 1; index >= 0; index -= 1) {
      const box = this.list[index];
      if (box && point.x >= box.x && point.x <= box.x + box.width && point.y >= box.y && point.y <= box.y + box.height) return box.id;
    }
    return null;
  }

  setEnabled(id: number, enabled: boolean): void {
    const box = this.list.find((candidate) => candidate.id === id);
    if (!box) return;
    this.pushUndo();
    box.enabled = enabled;
  }

  /** Adds a dragged rectangle. Returns false, changing nothing, when it is too small to be deliberate. */
  addDrawn(rect: Box): boolean {
    if (rect.width < MIN_DRAWN_SIZE || rect.height < MIN_DRAWN_SIZE) return false;
    this.addManual(rect);
    return true;
  }

  addCentered(): void {
    const width = Math.max(20, Math.round(this.image.width / 3));
    const height = Math.max(20, Math.round(this.image.height / 6));
    this.addManual({
      x: Math.floor((this.image.width - width) / 2),
      y: Math.floor((this.image.height - height) / 2),
      width,
      height,
    });
  }

  deleteSelected(): boolean {
    const index = this.list.findIndex((box) => box.id === this.selection);
    if (index < 0) return false;
    this.pushUndo();
    this.list.splice(index, 1);
    this.selection = this.list[Math.min(index, this.list.length - 1)]?.id ?? null;
    return true;
  }

  undo(): boolean {
    const previous = this.undoStack.pop();
    if (!previous) return false;
    this.redoStack.push({ boxes: cloneBoxes(this.list), selectedId: this.selection });
    this.list = previous.boxes;
    this.selection = previous.selectedId;
    return true;
  }

  redo(): boolean {
    const next = this.redoStack.pop();
    if (!next) return false;
    this.undoStack.push({ boxes: cloneBoxes(this.list), selectedId: this.selection });
    this.list = next.boxes;
    this.selection = next.selectedId;
    return true;
  }

  /** Applies edited coordinate fields to the selected box, clamped to the image. */
  editSelected(fields: GeometryFields): void {
    const current = this.selected;
    if (!current) return;
    this.pushUndo();
    const { width: imageWidth, height: imageHeight } = this.image;
    const left = Math.min(Math.max(0, Math.floor(fields.x)), imageWidth - 1);
    const top = Math.min(Math.max(0, Math.floor(fields.y)), imageHeight - 1);
    const right = Math.min(imageWidth, Math.max(left + 1, Math.ceil(fields.x + fields.width)));
    const bottom = Math.min(imageHeight, Math.max(top + 1, Math.ceil(fields.y + fields.height)));
    const edited = { ...current, x: left, y: top, width: right - left, height: bottom - top };
    this.list = this.list.map((box) => box.id === current.id ? edited : box);
  }

  /** Swaps every automatic box for fresh suggestions and selects the last one. */
  replaceAutomatic(drafts: readonly AutomaticDraft[]): number {
    this.pushUndo();
    this.list = this.list.filter((box) => box.source !== 'automatic');
    drafts.forEach((draft) => { this.list.push({ ...draft, id: this.nextId++ }); });
    this.selection = drafts.length > 0 ? this.list.at(-1)?.id ?? null : null;
    return drafts.length;
  }

  private addManual(rect: Box): void {
    this.pushUndo();
    const id = this.nextId++;
    this.list.push({ ...rect, id, source: 'manual', enabled: true });
    this.selection = id;
  }

  private pushUndo(): void {
    this.redoStack = [];
    this.undoStack.push({ boxes: cloneBoxes(this.list), selectedId: this.selection });
    if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
  }
}
