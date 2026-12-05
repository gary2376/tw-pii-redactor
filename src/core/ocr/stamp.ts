import { scaleOcrBox } from './geometry.ts';
import type { OcrBox, OcrLine, OcrResult } from './types.ts';

/** A red seal or SAMPLE stamp this large (share of all pixels) can hide printed lines from the recogniser. */
export const STAMP_MIN_SHARE = 0.01;
/** Above this many pixels the extra pass is not worth its time and memory. */
export const STAMP_MAX_PIXELS = 4_000_000;
const RED_MIN = 150;
const RED_LEAD = 80;
const PERCENTILE = 0.02;
const MIN_COVERED_SHARE = 0.8;

const isRed = (red: number, green: number, blue: number): boolean => red > RED_MIN && red - green > RED_LEAD && red - blue > RED_LEAD;

export function hasRedStamp(rgba: Uint8ClampedArray): boolean {
  const pixels = rgba.length / 4;
  let red = 0;
  for (let index = 0; index < rgba.length; index += 4) if (isRed(rgba[index] ?? 0, rgba[index + 1] ?? 0, rgba[index + 2] ?? 0)) red += 1;
  return pixels > 0 && red / pixels >= STAMP_MIN_SHARE;
}

/**
 * The red channel stretched to full range, written into every channel. Red ink reads as paper in it, black
 * print stays dark, so a text line under a red stamp becomes legible. Changes `rgba` in place.
 */
export function suppressRed(rgba: Uint8ClampedArray): void {
  const histogram = new Uint32Array(256);
  for (let index = 0; index < rgba.length; index += 4) histogram[rgba[index] ?? 0] = (histogram[rgba[index] ?? 0] ?? 0) + 1;
  const total = rgba.length / 4;
  let low = 0;
  let high = 255;
  let seen = 0;
  for (let value = 0; value < 256; value += 1) {
    seen += histogram[value] ?? 0;
    if (seen >= total * PERCENTILE) { low = value; break; }
  }
  seen = 0;
  for (let value = 255; value >= 0; value -= 1) {
    seen += histogram[value] ?? 0;
    if (seen >= total * PERCENTILE) { high = value; break; }
  }
  const gain = 255 / Math.max(1, high - low);
  for (let index = 0; index < rgba.length; index += 4) {
    const value = Math.max(0, Math.min(255, ((rgba[index] ?? 0) - low) * gain));
    rgba[index] = value;
    rgba[index + 1] = value;
    rgba[index + 2] = value;
  }
}

/** True when one known line alone covers enough of this box. Several partial overlaps do not count: none of them holds the whole reading. */
function mostlyCovered(box: OcrBox, known: readonly OcrLine[]): boolean {
  const target = box.width * box.height * MIN_COVERED_SHARE;
  return target > 0 && known.some(({ box: other }) => {
    const width = Math.min(box.x + box.width, other.x + other.width) - Math.max(box.x, other.x);
    const height = Math.min(box.y + box.height, other.y + other.height) - Math.max(box.y, other.y);
    return width > 0 && height > 0 && width * height >= target;
  });
}

/** Returns the first pass followed by extra lines whose own box no single known line covers by 80%. */
export function mergeExtraLines(first: OcrResult, extra: OcrResult): OcrResult {
  const scaled = extra.width === first.width && extra.height === first.height
    ? extra.lines
    : extra.lines.map((line): OcrLine => ({
      ...line,
      box: scaleOcrBox(line.box, extra, first),
      chars: line.chars.map((char) => ({ ...char, box: scaleOcrBox(char.box, extra, first) })),
    }));
  const fresh = scaled.filter((line) => !mostlyCovered(line.box, first.lines));
  return { ...first, ...(extra.partial ? { partial: true } : {}), lines: [...first.lines, ...fresh] };
}
