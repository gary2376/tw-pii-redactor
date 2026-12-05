import type { OcrBox } from './types.ts';

export interface Raster {
  width: number;
  height: number;
  /** RGBA, as `ImageData` holds it. */
  data: Uint8ClampedArray;
}

const THRESHOLD_RADIUS = 15;
const THRESHOLD_OFFSET = 12;
/** A 1D barcode row flips between bar and space at least this many times, in one stretch with no wide gap. */
const MIN_TRANSITIONS = 24;
const MIN_STRETCH_SHARE = 0.12;
const MAX_GAP_SHARE = 0.03;
const MIN_GAP = 6;
const MIN_BAND_SHARE = 0.04;
const MIN_BAND_ROWS = 8;
const ROW_GAP_TOLERANCE = 2;
const SAME_STRETCH = 0.7;
/** Bars are vertical: the top and the bottom of the band hold the same pattern, which a line of text does not. */
const MIN_VERTICAL_AGREEMENT = 0.9;
const MIN_WIDTH_CLASSES = 2;
const PAD = 2;

interface Stretch {
  from: number;
  to: number;
}

function luminance(raster: Raster): Uint8Array {
  const { width, height, data } = raster;
  const gray = new Uint8Array(width * height);
  for (let index = 0; index < gray.length; index += 1) {
    gray[index] = (data[index * 4]! * 77 + data[index * 4 + 1]! * 150 + data[index * 4 + 2]! * 29) >> 8;
  }
  return gray;
}

/** One row as bars (1) and spaces (0), against the mean of the pixels around each position. */
function binaryRow(gray: Uint8Array, width: number, y: number, out: Uint8Array, prefix: Int32Array): void {
  const row = y * width;
  for (let x = 0; x < width; x += 1) prefix[x + 1] = prefix[x]! + gray[row + x]!;
  for (let x = 0; x < width; x += 1) {
    const from = Math.max(0, x - THRESHOLD_RADIUS);
    const to = Math.min(width, x + THRESHOLD_RADIUS + 1);
    out[x] = gray[row + x]! < (prefix[to]! - prefix[from]!) / (to - from) - THRESHOLD_OFFSET ? 1 : 0;
  }
}

/** The longest stretch of the row in which the pattern flips often and never rests longer than a bar or space can. */
function denseStretch(bars: Uint8Array, width: number): Stretch | undefined {
  const maxGap = Math.max(MIN_GAP, Math.round(width * MAX_GAP_SHARE));
  let best: Stretch | undefined;
  let from = -1;
  let last = -1;
  let flips = 0;
  const close = (): void => {
    if (flips >= MIN_TRANSITIONS && last - from >= width * MIN_STRETCH_SHARE && (!best || last - from > best.to - best.from)) best = { from, to: last };
  };
  for (let x = 1; x < width; x += 1) {
    if (bars[x] === bars[x - 1]) continue;
    if (from < 0 || x - last > maxGap) {
      close();
      from = x;
      flips = 0;
    }
    flips += 1;
    last = x;
  }
  close();
  return best;
}

function agreement(top: Uint8Array, bottom: Uint8Array, stretch: Stretch): number {
  let same = 0;
  for (let x = stretch.from; x <= stretch.to; x += 1) if (top[x] === bottom[x]) same += 1;
  return same / (stretch.to - stretch.from + 1);
}

/** At least two bar widths in whole modules: a ruled grid or a dotted line has one width. */
function hasVariedBars(bars: Uint8Array, stretch: Stretch): boolean {
  const widths: number[] = [];
  let run = 0;
  for (let x = stretch.from; x <= stretch.to; x += 1) {
    if (bars[x] === 1) run += 1;
    else if (run > 0) { widths.push(run); run = 0; }
  }
  const module = Math.min(...widths);
  return new Set(widths.map((width) => Math.round(width / module))).size >= MIN_WIDTH_CLASSES;
}

/**
 * Rectangles holding a 1D barcode: tall bands of rows with many narrow bar flips whose top and bottom rows
 * match. It reads only the pixels and recognises the strip, not its content, so it may miss a faint or
 * rotated code. Cost is about four passes over the grey image.
 */
export function findBarcodes(raster: Raster): OcrBox[] {
  const { width, height } = raster;
  if (width < 32 || height < 16) return [];
  const gray = luminance(raster);
  const stretches: (Stretch | undefined)[] = [];
  const row = new Uint8Array(width);
  const prefix = new Int32Array(width + 1);
  for (let y = 0; y < height; y += 1) {
    binaryRow(gray, width, y, row, prefix);
    stretches.push(denseStretch(row, width));
  }

  const minRows = Math.max(MIN_BAND_ROWS, Math.round(height * MIN_BAND_SHARE));
  const found: OcrBox[] = [];
  let y = 0;
  while (y < height) {
    const first = stretches[y];
    if (!first) { y += 1; continue; }
    let band = { ...first };
    let bottom = y;
    let misses = 0;
    for (let next = y + 1; next < height && misses <= ROW_GAP_TOLERANCE; next += 1) {
      const stretch = stretches[next];
      const overlap = stretch ? Math.min(stretch.to, band.to) - Math.max(stretch.from, band.from) : -1;
      if (stretch && overlap >= SAME_STRETCH * Math.min(stretch.to - stretch.from, band.to - band.from)) {
        band = { from: Math.min(band.from, stretch.from), to: Math.max(band.to, stretch.to) };
        bottom = next;
        misses = 0;
      } else {
        misses += 1;
      }
    }
    const rows = bottom - y + 1;
    if (rows >= minRows) {
      const upper = new Uint8Array(width);
      const lower = new Uint8Array(width);
      binaryRow(gray, width, y + Math.floor(rows * 0.2), upper, prefix);
      binaryRow(gray, width, y + Math.floor(rows * 0.8), lower, prefix);
      if (agreement(upper, lower, band) >= MIN_VERTICAL_AGREEMENT && hasVariedBars(upper, band)) {
        found.push({
          x: Math.max(0, band.from - PAD),
          y: Math.max(0, y - PAD),
          width: Math.min(width, band.to + PAD + 1) - Math.max(0, band.from - PAD),
          height: Math.min(height, bottom + PAD + 1) - Math.max(0, y - PAD),
        });
      }
    }
    y = bottom + 1;
  }
  return found;
}
