import type { PixelRaster } from './geometry.ts';
import { OCR_MAX_INPUT_BYTES } from './upscale.ts';
import type { OcrBox, OcrLine, OcrResult } from './types.ts';

interface Size {
  width: number;
  height: number;
}

/** The long side of the picture the region finder looks at; a card is a large colour patch at this size. */
export const CARD_THUMBNAIL_SIDE = 400;
/** A pixel this far from the paper colour in some channel is print, card colour or desk, not paper. */
const PAPER_DISTANCE = 36;
const BORDER_RING = 2;
const MIN_FILL = 0.55;
const MIN_AREA_SHARE = 0.03;
/** A patch holding more of the picture than this is the document itself, which the first pass already read at full size. */
export const CARD_MAX_AREA_SHARE = 0.55;
const MIN_SIDE = 30;
const MAX_ASPECT = 4;
const MIN_LINES_INSIDE = 2;
/** The long side a card is enlarged to before the second reading, and the enlargement limits. */
const TARGET_SIDE = 1500;
export const CARD_MAX_SCALE = 3;
export const CARD_MIN_SCALE = 1.5;
export const CARD_MAX_REGIONS = 3;

export interface CardPlan {
  region: OcrBox;
  scale: number;
}

function paperColour(raster: PixelRaster): [number, number, number] {
  const { width, height, data } = raster;
  const samples: number[][] = [[], [], []];
  const take = (x: number, y: number): void => {
    for (let channel = 0; channel < 3; channel += 1) samples[channel]?.push(data[(y * width + x) * 4 + channel] ?? 255);
  };
  for (let ring = 0; ring < Math.min(BORDER_RING, width, height); ring += 1) {
    for (let x = 0; x < width; x += 1) { take(x, ring); take(x, height - 1 - ring); }
    for (let y = ring; y < height - ring; y += 1) { take(ring, y); take(width - 1 - ring, y); }
  }
  const median = (values: number[] | undefined): number => (values ?? []).sort((a, b) => a - b)[Math.floor((values?.length ?? 0) / 2)] ?? 255;
  return [median(samples[0]), median(samples[1]), median(samples[2])];
}

function printMask(raster: PixelRaster): Uint8Array {
  const { width, height, data } = raster;
  const [paperRed, paperGreen, paperBlue] = paperColour(raster);
  const mask = new Uint8Array(width * height);
  for (let index = 0; index < mask.length; index += 1) {
    const distance = Math.max(
      Math.abs((data[index * 4] ?? 0) - paperRed),
      Math.abs((data[index * 4 + 1] ?? 0) - paperGreen),
      Math.abs((data[index * 4 + 2] ?? 0) - paperBlue),
    );
    mask[index] = distance > PAPER_DISTANCE ? 1 : 0;
  }
  return mask;
}

function dilate(mask: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (mask[y * width + x] === 0) continue;
      for (let dy = Math.max(0, y - 1); dy <= Math.min(height - 1, y + 1); dy += 1) {
        for (let dx = Math.max(0, x - 1); dx <= Math.min(width - 1, x + 1); dx += 1) out[dy * width + dx] = 1;
      }
    }
  }
  return out;
}

interface Patch {
  left: number;
  top: number;
  right: number;
  bottom: number;
  filled: number;
}

/** Connected patches of non-paper colour, each with its bounding rectangle and how many undilated pixels it holds. */
function patches(raster: PixelRaster): Patch[] {
  const { width, height } = raster;
  const mask = printMask(raster);
  const joined = dilate(mask, width, height);
  const seen = new Uint8Array(mask.length);
  const found: Patch[] = [];
  const stack: number[] = [];
  for (let seed = 0; seed < joined.length; seed += 1) {
    if (joined[seed] === 0 || seen[seed] === 1) continue;
    const patch: Patch = { left: width, top: height, right: -1, bottom: -1, filled: 0 };
    seen[seed] = 1;
    stack.push(seed);
    while (stack.length > 0) {
      const at = stack.pop() ?? 0;
      const x = at % width;
      const y = (at - x) / width;
      patch.left = Math.min(patch.left, x);
      patch.right = Math.max(patch.right, x);
      patch.top = Math.min(patch.top, y);
      patch.bottom = Math.max(patch.bottom, y);
      patch.filled += mask[at] ?? 0;
      for (const next of [x > 0 ? at - 1 : -1, x < width - 1 ? at + 1 : -1, y > 0 ? at - width : -1, y < height - 1 ? at + width : -1]) {
        if (next >= 0 && joined[next] === 1 && seen[next] === 0) { seen[next] = 1; stack.push(next); }
      }
    }
    found.push(patch);
  }
  return found;
}

function enlargement(region: OcrBox): number {
  const scale = Math.min(CARD_MAX_SCALE, TARGET_SIDE / Math.max(region.width, region.height));
  const budget = Math.sqrt(OCR_MAX_INPUT_BYTES / (4 * region.width * region.height));
  return Math.min(scale, budget);
}

const inside = (region: OcrBox, line: OcrLine): boolean => {
  const x = line.box.x + line.box.width / 2;
  const y = line.box.y + line.box.height / 2;
  return x >= region.x && x <= region.x + region.width && y >= region.y && y <= region.y + region.height;
};

/**
 * Card-sized colour patches on a page that OCR read only coarsely: a card the size of a palm on an A4 scan
 * reaches the recogniser with glyphs a third of their readable size. A patch qualifies when it is solid, holds at
 * least two first-pass lines and is small enough that enlarging it to about 1500 px gains at least half again;
 * a patch that is most of the picture is the document itself and is left to the first pass. The largest few
 * are returned, each with the enlargement that keeps its bitmap inside the OCR input budget.
 */
export function planCardPasses(thumbnail: PixelRaster, source: Size, lines: readonly OcrLine[]): CardPlan[] {
  if (thumbnail.width < MIN_SIDE || thumbnail.height < MIN_SIDE) return [];
  const scaleX = source.width / thumbnail.width;
  const scaleY = source.height / thumbnail.height;
  const plans: CardPlan[] = [];
  for (const patch of patches(thumbnail)) {
    const width = patch.right - patch.left + 1;
    const height = patch.bottom - patch.top + 1;
    const share = (width * height) / (thumbnail.width * thumbnail.height);
    if (width < MIN_SIDE || height < MIN_SIDE || share < MIN_AREA_SHARE || share > CARD_MAX_AREA_SHARE) continue;
    if (Math.max(width, height) / Math.min(width, height) > MAX_ASPECT || patch.filled / (width * height) < MIN_FILL) continue;
    const x = Math.max(0, Math.floor(patch.left * scaleX));
    const y = Math.max(0, Math.floor(patch.top * scaleY));
    const region: OcrBox = {
      x,
      y,
      width: Math.min(source.width, Math.ceil((patch.right + 1) * scaleX)) - x,
      height: Math.min(source.height, Math.ceil((patch.bottom + 1) * scaleY)) - y,
    };
    const scale = enlargement(region);
    if (scale >= CARD_MIN_SCALE && lines.filter((line) => inside(region, line)).length >= MIN_LINES_INSIDE) plans.push({ region, scale });
  }
  return plans.sort((a, b) => b.region.width * b.region.height - a.region.width * a.region.height).slice(0, CARD_MAX_REGIONS);
}

/** The lines whose centre lies inside `region`, in their original order. */
export const linesInside = (region: OcrBox, lines: readonly OcrLine[]): OcrLine[] => lines.filter((line) => inside(region, line));

/** A reading of `region` enlarged by some factor, placed back at the region's position on the page of size `page`. */
export function placeInPage(reading: OcrResult, region: OcrBox, page: Size): OcrResult {
  const scaleX = region.width / reading.width;
  const scaleY = region.height / reading.height;
  const place = (box: OcrBox): OcrBox => ({ x: region.x + box.x * scaleX, y: region.y + box.y * scaleY, width: box.width * scaleX, height: box.height * scaleY });
  return {
    ...(reading.partial ? { partial: true } : {}),
    width: page.width,
    height: page.height,
    lines: reading.lines.map((line) => ({ ...line, box: place(line.box), chars: line.chars.map((char) => ({ ...char, box: place(char.box) })) })),
  };
}
