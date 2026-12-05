import { scaleOcrBox } from './geometry.ts';
import type { OcrResult } from './types.ts';

interface Size {
  width: number;
  height: number;
}

/** Under this long side the recogniser sees glyphs only a few pixels tall, so the OCR input is enlarged. */
export const OCR_SMALL_SIDE = 800;
const OCR_TARGET_SIDE = 1000;
const OCR_MAX_SCALE = 8;
/** One decoded RGBA copy of the enlarged input; the worker holds a second while it recognises. */
export const OCR_MAX_INPUT_BYTES = 1600 * 1600 * 4;

/** Whole-number enlargement that brings the long side to at least 1000 px, 1 for an image that is already large enough. */
export function ocrScale(size: Size): number {
  const longSide = Math.max(size.width, size.height);
  if (longSide >= OCR_SMALL_SIDE) return 1;
  return Math.min(OCR_MAX_SCALE, Math.ceil(OCR_TARGET_SIDE / longSide));
}

export function ocrInputSize(size: Size): Size {
  const scale = ocrScale(size);
  return { width: size.width * scale, height: size.height * scale };
}

/** Maps an OCR result of the enlarged input back to the pixels of `to`. */
export function scaleOcrResult(result: OcrResult, to: Size): OcrResult {
  if (result.width === to.width && result.height === to.height) return result;
  const box = (value: Parameters<typeof scaleOcrBox>[0]) => scaleOcrBox(value, result, to);
  return {
    ...(result.partial ? { partial: true } : {}),
    width: to.width,
    height: to.height,
    lines: result.lines.map((line) => ({
      ...line,
      box: box(line.box),
      chars: line.chars.map((char) => ({ ...char, box: box(char.box) })),
    })),
  };
}
