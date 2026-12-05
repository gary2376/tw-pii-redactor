import type { Size } from './mask.ts';

const BYTES_PER_PIXEL = 4;

/**
 * Memory budget for one tab, in decoded RGBA bytes.
 *
 * Resident while editing: the working-size source canvas plus an overlay and a
 * preview canvas at display size. The working side is capped, so this is constant
 * for any original: at most 3 x 2048 x 2048 x 4 B = 48 MiB. Load, OCR and pixel
 * refinement add one transient working-size copy each, never together with an export.
 *
 * A full-resolution export holds the decoded original and the output canvas at
 * once (2 x 4 B per pixel). MAX_OUTPUT_PIXELS is the largest original for which
 * that still fits in the budget next to the worst-case resident surfaces. Larger
 * originals are not refused: exportSize() shrinks the output to the largest size
 * that fits, and the boxes stay in original coordinates.
 */
export const MEMORY_BUDGET_BYTES = 256 * 1024 * 1024;
export const WORKING_MAX_SIDE = 2048;

const WORST_RESIDENT_BYTES = BYTES_PER_PIXEL * 3 * WORKING_MAX_SIDE * WORKING_MAX_SIDE;
export const MAX_OUTPUT_PIXELS = Math.floor((MEMORY_BUDGET_BYTES - WORST_RESIDENT_BYTES) / (2 * BYTES_PER_PIXEL));

const pixels = (size: Size): number => size.width * size.height;

export function workingSize(original: Size): Size {
  const scale = Math.min(1, WORKING_MAX_SIDE / Math.max(original.width, original.height));
  if (scale === 1) return { width: original.width, height: original.height };
  return {
    width: Math.max(1, Math.round(original.width * scale)),
    height: Math.max(1, Math.round(original.height * scale)),
  };
}

export function displaySize(working: Size, cssWidth: number, devicePixelRatio: number): Size {
  const target = Math.round(cssWidth * devicePixelRatio);
  if (!(target > 0) || target >= working.width) return { width: working.width, height: working.height };
  return { width: target, height: Math.max(1, Math.round(working.height * target / working.width)) };
}

export function residentEditingBytes(working: Size, display: Size): number {
  return BYTES_PER_PIXEL * (pixels(working) + 2 * pixels(display));
}

export function downloadPeakBytes(original: Size): number {
  return 2 * BYTES_PER_PIXEL * pixels(original);
}

export function canExportOriginal(original: Size): boolean {
  return pixels(original) <= MAX_OUTPUT_PIXELS;
}

/** Largest output that fits the budget: the original when it fits, otherwise the original scaled down uniformly. */
export function exportSize(original: Size): Size {
  if (canExportOriginal(original)) return { width: original.width, height: original.height };
  const scale = Math.sqrt(MAX_OUTPUT_PIXELS / pixels(original));
  let width = Math.max(1, Math.floor(original.width * scale));
  let height = Math.max(1, Math.floor(original.height * scale));
  while (width * height > MAX_OUTPUT_PIXELS) {
    if (width >= height) width -= 1;
    else height -= 1;
  }
  return { width, height };
}

const formatSize = (size: Size): string => `${size.width.toLocaleString('zh-TW')} × ${size.height.toLocaleString('zh-TW')}`;

/** Status text for an original that exceeds the export budget; empty when the output keeps the original size. */
export function exportReductionNote(original: Size): string {
  if (canExportOriginal(original)) return '';
  return `原圖超過記憶體預算（約 ${Math.floor(MAX_OUTPUT_PIXELS / 1_000_000)} 百萬像素），輸出圖片已縮小為 ${formatSize(exportSize(original))}（原圖 ${formatSize(original)}）`;
}
