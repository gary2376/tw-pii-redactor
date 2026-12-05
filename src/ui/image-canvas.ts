import { requiredContext } from './dom.ts';
import { displaySize, workingSize } from './image-budget.ts';
import type { BoxEditor } from './image-boxes.ts';
import { displayRectToImageBox, scaleBox, type Box, type IdentifiedBox } from './mask.ts';
import { isLowConfidence } from './pii-labels.ts';

interface Point {
  x: number;
  y: number;
}

interface Look {
  fill: string;
  stroke: string;
  dashed: boolean;
}

const SELECTED_LOOK: Look = { fill: 'rgba(15, 107, 99, 0.3)', stroke: '#0f6b63', dashed: false };

function lookOf(box: IdentifiedBox, selected: boolean): Look {
  const lowConfidence = box.source === 'automatic' && isLowConfidence(box.confidence);
  return {
    fill: !box.enabled
      ? 'rgba(24, 31, 35, 0.08)'
      : selected ? SELECTED_LOOK.fill : lowConfidence ? 'rgba(131, 91, 0, 0.24)' : 'rgba(24, 31, 35, 0.32)',
    stroke: selected ? SELECTED_LOOK.stroke : lowConfidence ? '#835b00' : '#181f23',
    dashed: !box.enabled || lowConfidence,
  };
}

/** The three canvases of the editor and the pointer drawing on them. Boxes live in the editor; this only shows and draws them. */
export class ImageCanvases {
  private readonly sourceContext: CanvasRenderingContext2D;
  private readonly overlayContext: CanvasRenderingContext2D;
  private readonly previewContext: CanvasRenderingContext2D;
  private loaded = false;
  private drag: { start: Point; draft: Box } | null = null;

  constructor(
    readonly source: HTMLCanvasElement,
    private readonly overlay: HTMLCanvasElement,
    private readonly preview: HTMLCanvasElement,
    private readonly stage: HTMLElement,
    private readonly editor: BoxEditor,
    private readonly onChange: () => void,
    announce: (message: string) => void,
  ) {
    this.sourceContext = requiredContext(source);
    this.overlayContext = requiredContext(overlay);
    this.previewContext = requiredContext(preview);
    this.attachPointer(announce);
    const resize = new ResizeObserver(() => this.fit());
    resize.observe(stage);
    resize.observe(overlay);
  }

  show(bitmap: ImageBitmap): void {
    const { width, height } = bitmap;
    [this.source, this.overlay, this.preview].forEach((canvas) => {
      canvas.width = width;
      canvas.height = height;
      canvas.style.setProperty('--ratio', String(width / height));
    });
    this.sourceContext.clearRect(0, 0, width, height);
    this.sourceContext.drawImage(bitmap, 0, 0);
    this.loaded = true;
  }

  release(): void {
    this.loaded = false;
    this.drag = null;
    [this.source, this.overlay, this.preview].forEach((canvas) => { canvas.width = 1; canvas.height = 1; });
  }

  sourcePixels(): ImageData {
    return this.sourceContext.getImageData(0, 0, this.source.width, this.source.height);
  }

  draw(): void {
    const { boxes, selectedId } = this.editor;
    this.overlayContext.clearRect(0, 0, this.overlay.width, this.overlay.height);
    boxes.forEach((box) => this.drawBox(box, lookOf(box, box.id === selectedId)));
    if (this.drag) this.drawBox(this.drag.draft, SELECTED_LOOK);
    this.previewContext.clearRect(0, 0, this.preview.width, this.preview.height);
    this.previewContext.drawImage(this.source, 0, 0, this.preview.width, this.preview.height);
    this.previewContext.fillStyle = '#000000';
    const { width, height } = this.editor.imageSize;
    for (const box of this.editor.enabledBoxes) {
      const left = Math.ceil(box.x * this.preview.width / width);
      const top = Math.ceil(box.y * this.preview.height / height);
      const right = Math.floor((box.x + box.width) * this.preview.width / width);
      const bottom = Math.floor((box.y + box.height) * this.preview.height / height);
      if (right > left && bottom > top) this.previewContext.fillRect(left, top, right - left, bottom - top);
    }
  }

  /** Resizes the display canvases to the width the stylesheet gives them. Call once the workspace is visible. */
  fit(): void {
    if (!this.loaded || this.overlay.clientWidth === 0) return;
    const fitted = displaySize(workingSize(this.editor.imageSize), this.overlay.clientWidth, window.devicePixelRatio || 1);
    if (fitted.width === this.overlay.width && fitted.height === this.overlay.height) return;
    [this.overlay, this.preview].forEach((canvas) => { canvas.width = fitted.width; canvas.height = fitted.height; });
    this.onChange();
  }

  private toDisplayed(box: Box): Box {
    return scaleBox(box, this.editor.imageSize, { width: this.overlay.width, height: this.overlay.height });
  }

  private drawBox(original: Box, look: Look): void {
    const context = this.overlayContext;
    const box = this.toDisplayed(original);
    context.fillStyle = look.fill;
    context.strokeStyle = look.stroke;
    context.lineWidth = Math.max(2, this.overlay.width / 700);
    context.setLineDash(look.dashed ? [6, 4] : []);
    context.fillRect(box.x, box.y, box.width, box.height);
    context.strokeRect(box.x, box.y, box.width, box.height);
    context.setLineDash([]);
  }

  private pointerToImage(event: PointerEvent): Point {
    const rect = this.overlay.getBoundingClientRect();
    const mapped = displayRectToImageBox(
      { x: event.clientX - rect.left, y: event.clientY - rect.top, width: 0, height: 0 },
      { width: rect.width, height: rect.height },
      this.editor.imageSize,
    );
    return { x: mapped.x, y: mapped.y };
  }

  private attachPointer(announce: (message: string) => void): void {
    const overlay = this.overlay;
    overlay.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      const point = this.pointerToImage(event);
      const hitId = this.editor.hit(point);
      if (hitId !== null) {
        this.editor.select(hitId);
        this.onChange();
        return;
      }
      overlay.setPointerCapture(event.pointerId);
      this.drag = { start: point, draft: { x: point.x, y: point.y, width: 0, height: 0 } };
      this.editor.select(null);
      this.onChange();
    });
    overlay.addEventListener('pointermove', (event) => {
      if (!this.drag || !overlay.hasPointerCapture(event.pointerId)) return;
      const { start } = this.drag;
      const point = this.pointerToImage(event);
      this.drag.draft = {
        x: Math.min(start.x, point.x), y: Math.min(start.y, point.y),
        width: Math.abs(point.x - start.x), height: Math.abs(point.y - start.y),
      };
      this.onChange();
    });
    const finish = (event: PointerEvent): void => {
      if (!this.drag || !overlay.hasPointerCapture(event.pointerId)) return;
      overlay.releasePointerCapture(event.pointerId);
      const { draft } = this.drag;
      this.drag = null;
      if (this.editor.addDrawn(draft)) announce(`已新增打碼框，目前共 ${this.editor.boxes.length} 個。`);
      this.onChange();
    };
    overlay.addEventListener('pointerup', finish);
    overlay.addEventListener('pointercancel', finish);
  }
}
