import { FaceClient, type FaceDetector } from '../core/face/client.ts';
import { expandFaceBox } from '../core/face/expand.ts';
import type { FaceResult } from '../core/face/types.ts';
import { assessDocument } from '../core/detectors/document-evidence.ts';
import { titleLines } from '../core/detectors/documents.ts';
import { OcrClient } from '../core/ocr/client.ts';
import { findBarcodes } from '../core/ocr/barcode.ts';
import { CARD_THUMBNAIL_SIDE, linesInside, placeInPage, planCardPasses } from '../core/ocr/card-region.ts';
import { buildOcrDocument, scaleOcrBox, type PixelRaster } from '../core/ocr/geometry.ts';
import { STAMP_MAX_PIXELS, hasRedStamp, mergeExtraLines, suppressRed } from '../core/ocr/stamp.ts';
import { suggestionsFromOcr } from '../core/ocr/suggestions.ts';
import { ocrInputSize, scaleOcrResult } from '../core/ocr/upscale.ts';
import type { OcrBox, OcrLine, OcrResult } from '../core/ocr/types.ts';
import { requiredContext } from './dom.ts';
import type { AutomaticDraft } from './image-boxes.ts';
import type { ImageCanvases } from './image-canvas.ts';
import { scaleBox, type Size } from './mask.ts';

/** Builds the bitmap a worker receives: the source itself, or a smoothed enlargement of it. */
export type BitmapFactory = (source: HTMLCanvasElement, size: Size) => Promise<ImageBitmap>;

export const createWorkingBitmap: BitmapFactory = async (source, { width, height }) => {
  if (width === source.width && height === source.height) return createImageBitmap(source);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  try {
    const context = requiredContext(canvas);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(source, 0, 0, width, height);
    return await createImageBitmap(canvas);
  } finally {
    canvas.width = 1;
    canvas.height = 1;
  }
};

/** Builds the bitmap of one rectangle of the source drawn at `size`. */
export type CropFactory = (source: HTMLCanvasElement, region: OcrBox, size: Size) => Promise<ImageBitmap>;

/** A small copy of the source, as pixels, for finding card-sized patches. */
export type ThumbnailFactory = (source: HTMLCanvasElement) => PixelRaster;

export const createCropBitmap: CropFactory = async (source, region, { width, height }) => {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  try {
    const context = requiredContext(canvas);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(source, region.x, region.y, region.width, region.height, 0, 0, width, height);
    return await createImageBitmap(canvas);
  } finally {
    canvas.width = 1;
    canvas.height = 1;
  }
};

export const createThumbnail: ThumbnailFactory = (source) => {
  const scale = Math.min(1, CARD_THUMBNAIL_SIDE / Math.max(source.width, source.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(source.width * scale));
  canvas.height = Math.max(1, Math.round(source.height * scale));
  try {
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('瀏覽器無法建立縮圖畫布');
    context.imageSmoothingEnabled = true;
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    return context.getImageData(0, 0, canvas.width, canvas.height);
  } finally {
    canvas.width = 1;
    canvas.height = 1;
  }
};

export interface RecognitionIo {
  ocrClient?: Pick<OcrClient, 'recognize'>;
  bitmap?: BitmapFactory;
  crop?: CropFactory;
  thumbnail?: ThumbnailFactory;
}

/** What was recognised for one image, kept with that image so coming back to it needs no second pass. */
export interface RecognitionSnapshot {
  ocr: OcrResult | null;
  faces: FaceResult | null;
}

const hasLicenseTitle = (lines: readonly OcrLine[]): boolean =>
  titleLines(lines.map((line) => line.text)).some((title) => title.kind === 'driverLicense' && title.full);

export const FACE_FAILED = '人臉偵測模型無法載入或執行，本次只偵測文字；請自行檢查人臉並用手動畫框遮蔽。';

/** OCR and face results for the loaded image, cached until the workspace is released. */
export class Recognition {
  private ocr: OcrResult | null = null;
  private faces: FaceResult | null = null;
  private facePending: Promise<FaceResult> | null = null;
  private pending: Promise<OcrResult> | null = null;
  private client: Pick<OcrClient, 'recognize'> | null = null;

  /**
   * @param revision changes whenever the loaded image changes; results from an older value are dropped.
   */
  constructor(
    private readonly canvases: ImageCanvases,
    private readonly revision: () => number,
    private readonly report: (progress: string) => void,
    private readonly faceDetector: FaceDetector = new FaceClient(),
    private readonly io: RecognitionIo = {},
  ) {}

  get result(): OcrResult | null {
    return this.ocr;
  }

  snapshot(): RecognitionSnapshot {
    return { ocr: this.ocr, faces: this.faces };
  }

  /** Replaces the cache with what was saved for the image now on screen; null starts that image empty. */
  restore(saved: RecognitionSnapshot | null): void {
    this.release();
    this.ocr = saved?.ocr ?? null;
    this.faces = saved?.faces ?? null;
  }

  release(): void {
    this.ocr = null;
    this.faces = null;
    this.pending = null;
    this.facePending = null;
  }

  async recognize(): Promise<OcrResult> {
    if (this.ocr) return this.ocr;
    if (this.pending) return this.pending;
    const revision = this.revision();
    const pending = this.pending = (async () => {
      const source = this.canvases.source;
      const bitmap = await (this.io.bitmap ?? createWorkingBitmap)(source, ocrInputSize(source));
      this.client ??= this.io.ocrClient ?? new OcrClient();
      const result = await this.client.recognize(bitmap, (progress) => {
        if (revision === this.revision()) this.report(progress);
      });
      if (revision !== this.revision()) throw new Error('圖片已更換，已忽略上一張圖片的辨識結果。');
      const stamped = await this.withStampPass(scaleOcrResult(result, source), revision);
      if (revision !== this.revision()) throw new Error('圖片已更換，已忽略上一張圖片的辨識結果。');
      return this.withCardPass(stamped, revision);
    })();
    try {
      const result = await pending;
      if (revision !== this.revision()) throw new Error('圖片已更換，已忽略上一張圖片的辨識結果。');
      this.ocr = result;
      return result;
    } finally {
      if (this.pending === pending) this.pending = null;
    }
  }

  /**
   * A confirmed document with a red seal or SAMPLE stamp gets a second recognition on its red channel, where the stamp
   * disappears, and the lines the first pass missed are added. A failure keeps the first result.
   */
  private async withStampPass(first: OcrResult, revision: number): Promise<OcrResult> {
    const source = this.canvases.source;
    if (source.width * source.height > STAMP_MAX_PIXELS || assessDocument(buildOcrDocument(first.lines).text).confirmed === null) return first;
    try {
      const pixels = this.canvases.sourcePixels();
      if (!hasRedStamp(pixels.data)) return first;
      suppressRed(pixels.data);
      const scratch = document.createElement('canvas');
      scratch.width = pixels.width;
      scratch.height = pixels.height;
      requiredContext(scratch).putImageData(pixels, 0, 0);
      const bitmap = await (this.io.bitmap ?? createWorkingBitmap)(scratch, ocrInputSize(source));
      scratch.width = 1;
      scratch.height = 1;
      const extra = await this.client?.recognize(bitmap, () => undefined);
      return extra && revision === this.revision() ? mergeExtraLines(first, scaleOcrResult(extra, source)) : first;
    } catch {
      return { ...first, partial: true };
    }
  }

  /**
   * A confirmed document that sits as a small card inside a larger picture, an A4 page with a licence on it, reaches
   * the recogniser with glyphs too small to read. Each card-sized patch holding first-pass lines is read again,
   * enlarged, and the lines the first pass missed are added. A card whose own lines carry a licence title is kept
   * as a rectangle so the whole card is covered, not only the lines read. A failing patch keeps what exists.
   */
  private async withCardPass(first: OcrResult, revision: number): Promise<OcrResult> {
    const source = this.canvases.source;
    if (assessDocument(buildOcrDocument(first.lines).text).confirmed === null) return first;
    let plans: ReturnType<typeof planCardPasses>;
    try {
      plans = planCardPasses((this.io.thumbnail ?? createThumbnail)(source), source, first.lines);
    } catch {
      return { ...first, partial: true };
    }
    let merged = first;
    for (const { region, scale } of plans) {
      if (revision !== this.revision()) break;
      try {
        const size = { width: Math.round(region.width * scale), height: Math.round(region.height * scale) };
        const bitmap = await (this.io.crop ?? createCropBitmap)(source, region, size);
        const extra = await this.client?.recognize(bitmap, () => undefined);
        if (extra && revision === this.revision()) merged = mergeExtraLines(merged, placeInPage(extra, region, source));
      } catch {
        merged = { ...merged, partial: true };
      }
    }
    const cards = plans.map(({ region }) => region).filter((region) => hasLicenseTitle(linesInside(region, merged.lines)));
    return cards.length > 0 ? { ...merged, cards } : merged;
  }

  /**
   * True when face boxes are cached for the loaded image. False after a model failure or when the image changed.
   * Run it before recognize(): the face worker is terminated afterwards, so its WebAssembly memory is already
   * returned when the OCR worker grows its own. Run after OCR, the two coexisted and raised the 12 MP peak by about 35 MiB.
   */
  async ensureFaces(): Promise<boolean> {
    if (this.faces) return true;
    const revision = this.revision();
    this.facePending ??= (async () => {
      const source = this.canvases.source;
      return this.faceDetector.detect(await (this.io.bitmap ?? createWorkingBitmap)(source, source));
    })();
    const pending = this.facePending;
    try {
      const result = await pending;
      if (revision !== this.revision()) return false;
      this.faces = result;
      return true;
    } catch {
      return false;
    } finally {
      if (this.facePending === pending) this.facePending = null;
      this.faceDetector.release();
    }
  }

  /** Suggested boxes in original-image pixels. Reads the working pixels only when the OCR image matches them and refinement is wanted. */
  draftBoxes(result: OcrResult, coverAllText: boolean, original: Size): AutomaticDraft[] {
    const source = this.canvases.source;
    const pixels = coverAllText || result.width !== source.width || result.height !== source.height
      ? undefined
      : this.canvases.sourcePixels();
    const suggestions = suggestionsFromOcr(result, coverAllText, pixels);
    const text = suggestions.map((suggestion): AutomaticDraft => ({
      ...scaleOcrBox(suggestion.box, result, original),
      source: 'automatic',
      type: suggestion.type,
      confidence: suggestion.confidence,
      detectedBy: suggestion.source,
      enabled: true,
      text: suggestion.text,
    }));
    return [...text, ...(coverAllText ? [...this.barcodeDrafts(result, original), ...this.cardDrafts(result, original)] : []), ...this.faceDrafts(original)];
  }

  /** 證件模式 also covers barcode strips, which no text rule sees: the one on an ID back or a health card encodes its number. */
  private barcodeDrafts(result: OcrResult, original: Size): AutomaticDraft[] {
    const source = this.canvases.source;
    if (result.width !== source.width || result.height !== source.height) return [];
    return findBarcodes(this.canvases.sourcePixels()).map((box): AutomaticDraft => ({
      ...scaleOcrBox(box, source, original),
      source: 'automatic',
      type: 'barcode',
      confidence: 0.8,
      detectedBy: 'rule',
      enabled: true,
      text: '',
    }));
  }

  /** The rectangle of each licence card found inside the page: lines and the photo are covered separately, the card is covered whole. */
  private cardDrafts(result: OcrResult, original: Size): AutomaticDraft[] {
    return (result.cards ?? []).map((card): AutomaticDraft => ({
      ...scaleOcrBox(card, result, original),
      source: 'automatic',
      type: 'allText',
      confidence: 0.8,
      detectedBy: 'rule',
      enabled: true,
      text: '',
    }));
  }

  private faceDrafts(original: Size): AutomaticDraft[] {
    const analysed = this.faces;
    if (!analysed) return [];
    return analysed.faces.map((face) => ({
      ...scaleBox(expandFaceBox(face, analysed), analysed, original),
      source: 'automatic',
      type: 'face',
      confidence: face.score,
      detectedBy: 'face',
      enabled: true,
      text: '',
    }));
  }
}
