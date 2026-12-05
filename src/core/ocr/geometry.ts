import { normalizeOcrChinese } from '../detectors/normalize.ts';
import type { OcrBox, OcrCharacter, OcrLine } from './types.ts';

const DEFAULT_PADDING = 3;
const IDENTIFIER_GAP_CHARACTERS = 0.6;
/**
 * Hard ceiling, in estimated character widths and padding included, on how far a
 * high-sensitivity identifier box may grow past the OCR-estimated span on each
 * side. Three characters covers the observed estimate error (a start about three
 * widths late on a real sample) at the price of sometimes covering a neighbouring
 * label. Fully covering the identifier outranks keeping that label visible. If the
 * estimate is off by more than this, the cap wins and the reviewer must adjust the box.
 * A span that touches the line's own start or end never grows past it on that side:
 * the line rectangle is measured, only the boundaries inside it are estimated.
 */
export const IDENTIFIER_MAX_EXTENSION_CHARACTERS = 3;

function characterWeight(char: string): number {
  // These are em-like ratios, not font metrics. Common UI fonts render ASCII
  // letters/digits around half a CJK cell; spaces and punctuation are narrower.
  // Full-width forms, CJK and emoji keep a full cell. Pixel refinement below is
  // still responsible for the conservative final boundary.
  if (/^[A-Za-z0-9\uff61-\uff9f]$/u.test(char)) return 0.55;
  if (char === ' ') return 0.3;
  if (/^[\u0000-\u007f]$/u.test(char)) return 0.35;
  return 1;
}

export interface PixelRaster {
  width: number;
  height: number;
  /** RGBA (ImageData-compatible) or one grayscale byte per pixel. */
  data: Uint8Array | Uint8ClampedArray;
}

export interface RefineSpanOptions {
  estimatedCharacterWidth?: number;
  maxSearchCharacters?: number;
  fallbackCharacters?: number;
  padding?: number;
  minGapColumns?: number;
  /** Identifier mode: least outward growth, in estimated character widths, before searching for a real gap. */
  minExtensionCharacters?: number;
  /** Identifier mode: hard cap on outward growth including padding. Defaults to IDENTIFIER_MAX_EXTENSION_CHARACTERS. */
  maxExtensionCharacters?: number;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  values.sort((a, b) => a - b);
  const middle = Math.floor(values.length / 2);
  return values.length % 2 === 0
    ? ((values[middle - 1] ?? 0) + (values[middle] ?? 0)) / 2
    : values[middle] ?? 0;
}

function rasterChannels(pixels: PixelRaster): 1 | 4 {
  return pixels.data.length >= pixels.width * pixels.height * 4 ? 4 : 1;
}

function samplePixel(pixels: PixelRaster, x: number, y: number, channels: 1 | 4): [number, number, number] {
  const index = (y * pixels.width + x) * channels;
  const first = pixels.data[index] ?? 0;
  if (channels === 1) return [first, first, first];
  return [first, pixels.data[index + 1] ?? first, pixels.data[index + 2] ?? first];
}

function estimateBackground(
  pixels: PixelRaster,
  bounds: { left: number; top: number; right: number; bottom: number },
  channels: 1 | 4,
): [number, number, number] {
  const thickness = Math.max(1, Math.min(4, Math.round((bounds.bottom - bounds.top) * 0.15)));
  const samples: Array<[number, number, number]> = [];
  const add = (x: number, y: number): void => {
    if (x >= 0 && x < pixels.width && y >= 0 && y < pixels.height) samples.push(samplePixel(pixels, x, y, channels));
  };

  for (let x = bounds.left - thickness; x < bounds.right + thickness; x += 1) {
    for (let offset = 1; offset <= thickness; offset += 1) {
      add(x, bounds.top - offset);
      add(x, bounds.bottom - 1 + offset);
    }
  }
  for (let y = bounds.top; y < bounds.bottom; y += 1) {
    for (let offset = 1; offset <= thickness; offset += 1) {
      add(bounds.left - offset, y);
      add(bounds.right - 1 + offset, y);
    }
  }

  // At image edges the outside ring can be sparse. Text normally occupies less
  // than half the line rectangle, so channel medians remain a useful fallback.
  if (samples.length < 8) {
    for (let y = bounds.top; y < bounds.bottom; y += 1) {
      for (let x = bounds.left; x < bounds.right; x += 1) add(x, y);
    }
  }
  return [
    median(samples.map((sample) => sample[0])),
    median(samples.map((sample) => sample[1])),
    median(samples.map((sample) => sample[2])),
  ];
}

function colorDifference(pixel: [number, number, number], background: [number, number, number]): number {
  return Math.max(
    Math.abs(pixel[0] - background[0]),
    Math.abs(pixel[1] - background[1]),
    Math.abs(pixel[2] - background[2]),
  );
}

/**
 * Conservatively moves an estimated horizontal span to surrounding low-ink
 * column runs. It supports ImageData-compatible RGBA and grayscale rasters,
 * never contracts [x0, x1], and returns coordinates in the raster's space.
 */
export function refineSpanBox(
  pixels: PixelRaster,
  lineBox: OcrBox,
  interval: readonly [number, number],
  options: RefineSpanOptions = {},
): OcrBox {
  if (pixels.width <= 0 || pixels.height <= 0 || lineBox.width <= 0 || lineBox.height <= 0) {
    return { x: interval[0], y: lineBox.y, width: Math.max(0, interval[1] - interval[0]), height: lineBox.height };
  }

  const left = Math.max(0, Math.min(pixels.width, interval[0]));
  const right = Math.max(left, Math.min(pixels.width, interval[1]));
  const lineLeft = Math.max(0, Math.floor(lineBox.x));
  const lineTop = Math.max(0, Math.floor(lineBox.y));
  const lineRight = Math.min(pixels.width, Math.max(lineLeft + 1, Math.ceil(lineBox.x + lineBox.width)));
  const lineBottom = Math.min(pixels.height, Math.max(lineTop + 1, Math.ceil(lineBox.y + lineBox.height)));
  const channels = rasterChannels(pixels);
  const background = estimateBackground(
    pixels,
    { left: lineLeft, top: lineTop, right: lineRight, bottom: lineBottom },
    channels,
  );

  const ringDifferences: number[] = [];
  const ringY = [lineTop - 1, lineBottom];
  for (let x = lineLeft; x < lineRight; x += 1) {
    ringY.forEach((y) => {
      if (y >= 0 && y < pixels.height) ringDifferences.push(colorDifference(samplePixel(pixels, x, y, channels), background));
    });
  }
  const noiseMedian = median([...ringDifferences]);
  const noiseMad = median(ringDifferences.map((value) => Math.abs(value - noiseMedian)));
  const inkThreshold = Math.max(12, noiseMedian + Math.max(6, noiseMad * 4));
  const columnInk = new Map<number, number>();
  for (let x = lineLeft; x < lineRight; x += 1) {
    let inkPixels = 0;
    for (let y = lineTop; y < lineBottom; y += 1) {
      if (colorDifference(samplePixel(pixels, x, y, channels), background) >= inkThreshold) inkPixels += 1;
    }
    columnInk.set(x, inkPixels / Math.max(1, lineBottom - lineTop));
  }

  const charWidth = Math.max(1, options.estimatedCharacterWidth ?? Math.max(lineBox.height * 0.6, (right - left) / 4));
  const minExtension = Math.max(0, options.minExtensionCharacters ?? 0) * charWidth;
  const identifier = minExtension > 0;
  const maxExtension = Math.max(minExtension, (options.maxExtensionCharacters ?? IDENTIFIER_MAX_EXTENSION_CHARACTERS) * charWidth);
  const searchDistance = identifier
    ? Math.ceil(maxExtension - minExtension)
    : Math.max(1, Math.ceil(charWidth * (options.maxSearchCharacters ?? 2)));
  const fallbackDistance = identifier
    ? maxExtension - minExtension
    : Math.max(1, Math.ceil(charWidth * (options.fallbackCharacters ?? 1.5)));
  const defaultGapColumns = options.minGapColumns ?? Math.max(1, Math.min(3, Math.round(charWidth * 0.08)));
  const minGapColumns = identifier ? Math.max(defaultGapColumns, Math.ceil(charWidth * IDENTIFIER_GAP_CHARACTERS)) : defaultGapColumns;
  const isGap = (x: number): boolean => (columnInk.get(x) ?? 0) <= 0.05;
  const searchLeft = left - minExtension;
  const searchRight = right + minExtension;

  const leftStop = Math.max(lineLeft, Math.floor(searchLeft) - searchDistance);
  let refinedLeft: number | null = null;
  let run = 0;
  for (let x = Math.min(lineRight - 1, Math.floor(searchLeft)); x >= leftStop; x -= 1) {
    run = isGap(x) ? run + 1 : 0;
    if (run >= minGapColumns) {
      refinedLeft = x;
      break;
    }
  }
  if (refinedLeft === null && !identifier && leftStop === lineLeft) refinedLeft = lineLeft;

  const rightStop = Math.min(lineRight, Math.ceil(searchRight) + searchDistance);
  let refinedRight: number | null = null;
  run = 0;
  for (let x = Math.max(lineLeft, Math.ceil(searchRight) - 1); x < rightStop; x += 1) {
    run = isGap(x) ? run + 1 : 0;
    if (run >= minGapColumns) {
      refinedRight = x + 1;
      break;
    }
  }
  if (refinedRight === null && !identifier && rightStop === lineRight) refinedRight = lineRight;

  const padding = Math.max(0, options.padding ?? 2);
  const touchesLineStart = left <= lineLeft + 1;
  const touchesLineEnd = right >= lineRight - 1;
  const grownLeft = (touchesLineStart ? left : Math.min(left, searchLeft, refinedLeft ?? searchLeft - fallbackDistance)) - padding;
  const grownRight = (touchesLineEnd ? right : Math.max(right, searchRight, refinedRight ?? searchRight + fallbackDistance)) + padding;
  const outputLeft = Math.max(0, Math.floor(identifier ? Math.max(grownLeft, left - maxExtension) : grownLeft));
  const outputRight = Math.min(pixels.width, Math.ceil(identifier ? Math.min(grownRight, right + maxExtension) : grownRight));
  const outputTop = Math.max(0, Math.floor(lineBox.y - padding));
  const outputBottom = Math.min(pixels.height, Math.ceil(lineBox.y + lineBox.height + padding));
  return { x: outputLeft, y: outputTop, width: outputRight - outputLeft, height: outputBottom - outputTop };
}

function expandBox(box: OcrBox, padding = DEFAULT_PADDING): OcrBox {
  return {
    x: Math.max(0, box.x - padding),
    y: Math.max(0, box.y - padding),
    width: box.width + Math.min(padding, box.x) + padding,
    height: box.height + Math.min(padding, box.y) + padding,
  };
}

/** Estimates character boxes because ppu-paddle-ocr exposes line-level boxes only. */
export function estimateCharacterBoxes(text: string, lineBox: OcrBox, padding = DEFAULT_PADDING): OcrCharacter[] {
  const characters = Array.from(text);
  const totalWeight = characters.reduce((sum, char) => sum + characterWeight(char), 0);
  if (totalWeight === 0 || lineBox.width <= 0 || lineBox.height <= 0) return [];

  let usedWeight = 0;
  let utf16Offset = 0;
  return characters.map((rawChar) => {
    const char = normalizeOcrChinese(rawChar);
    const weight = characterWeight(rawChar);
    const left = lineBox.x + lineBox.width * usedWeight / totalWeight;
    usedWeight += weight;
    const right = lineBox.x + lineBox.width * usedWeight / totalWeight;
    const start = utf16Offset;
    utf16Offset += char.length;
    return {
      char,
      start,
      end: utf16Offset,
      box: expandBox({ x: left, y: lineBox.y, width: right - left, height: lineBox.height }, padding),
    };
  });
}

export function normalizeOcrLine(text: string, box: OcrBox, confidence: number): OcrLine {
  const normalized = normalizeOcrChinese(text);
  return {
    text: normalized,
    box: expandBox(box),
    confidence,
    chars: estimateCharacterBoxes(normalized, box),
  };
}

export function unionBoxes(boxes: readonly OcrBox[]): OcrBox | null {
  if (boxes.length === 0) return null;
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  const right = Math.max(...boxes.map((box) => box.x + box.width));
  const bottom = Math.max(...boxes.map((box) => box.y + box.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export interface DocumentCharacter extends OcrCharacter {
  lineIndex: number;
  confidence: number;
  /** UTF-16 offsets in the newline-joined OCR document. */
  documentStart: number;
  documentEnd: number;
}

export interface OcrDocument {
  text: string;
  characters: DocumentCharacter[];
}

export function buildOcrDocument(lines: readonly OcrLine[]): OcrDocument {
  let text = '';
  const characters: DocumentCharacter[] = [];
  lines.forEach((line, lineIndex) => {
    if (lineIndex > 0) text += '\n';
    const lineStart = text.length;
    text += line.text;
    line.chars.forEach((char) => characters.push({
      ...char,
      lineIndex,
      confidence: line.confidence,
      documentStart: lineStart + char.start,
      documentEnd: lineStart + char.end,
    }));
  });
  return { text, characters };
}

export interface SpanBox {
  box: OcrBox;
  confidence: number;
  lineIndex: number;
}

/** Maps a UTF-16 document span back to one conservative box per touched line. */
export function boxesForSpan(document: OcrDocument, start: number, end: number): SpanBox[] {
  const touched = document.characters.filter((char) => char.documentStart < end && char.documentEnd > start);
  const byLine = new Map<number, DocumentCharacter[]>();
  touched.forEach((char) => byLine.set(char.lineIndex, [...(byLine.get(char.lineIndex) ?? []), char]));
  return [...byLine.entries()].flatMap(([lineIndex, characters]) => {
    const box = unionBoxes(characters.map((char) => char.box));
    return box ? [{ box, confidence: Math.min(...characters.map((char) => char.confidence)), lineIndex }] : [];
  });
}

/** The part of `box` inside a `size` image; a box wholly outside collapses to zero width or height at the nearest edge. */
export function clampBox(box: OcrBox, size: { width: number; height: number }): OcrBox {
  const left = Math.min(size.width, Math.max(0, box.x));
  const top = Math.min(size.height, Math.max(0, box.y));
  const right = Math.min(size.width, Math.max(left, box.x + box.width));
  const bottom = Math.min(size.height, Math.max(top, box.y + box.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Maps a box between image sizes, rounding outward, and keeps the result inside `to`. */
export function scaleOcrBox(box: OcrBox, from: { width: number; height: number }, to: { width: number; height: number }): OcrBox {
  if (from.width <= 0 || from.height <= 0) return { x: 0, y: 0, width: 0, height: 0 };
  const left = Math.floor(box.x * to.width / from.width);
  const top = Math.floor(box.y * to.height / from.height);
  const right = Math.ceil((box.x + box.width) * to.width / from.width);
  const bottom = Math.ceil((box.y + box.height) * to.height / from.height);
  return clampBox({ x: left, y: top, width: right - left, height: bottom - top }, to);
}
