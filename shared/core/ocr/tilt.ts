import { unionBoxes } from './geometry.ts';
import type { OcrBox, OcrLine } from './types.ts';

export interface Size {
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

/** A rectangle of the original image that was drawn rotated onto its own canvas. */
export interface RotationFrame {
  /** Clockwise rotation applied to the region, in degrees. */
  degrees: number;
  /** The region of the original image, in original pixels. */
  region: OcrBox;
  /** Canvas size that holds the rotated region exactly. */
  size: Size;
}

export interface GrayRaster {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

/** Absorbs the 1e-16 error of cos(90 degrees) so an exact edge does not round out by a whole pixel. */
const ROUNDING_SLACK = 1e-6;

const radians = (degrees: number): number => degrees * Math.PI / 180;

/** Largest rotated canvas worth allocating; a region that would need more is skipped. */
export const MAX_ROTATED_PIXELS = 8_000_000;

export const fitsRotatedBudget = (frame: RotationFrame): boolean => frame.size.width * frame.size.height <= MAX_ROTATED_PIXELS;

export function rotationFrame(region: OcrBox, degrees: number): RotationFrame {
  const cos = Math.abs(Math.cos(radians(degrees)));
  const sin = Math.abs(Math.sin(radians(degrees)));
  return {
    degrees,
    region,
    size: {
      width: Math.ceil(region.width * cos + region.height * sin - 1e-9),
      height: Math.ceil(region.width * sin + region.height * cos - 1e-9),
    },
  };
}

/** Maps a point of the rotated canvas back to original-image pixels. */
export function pointFromRotated(frame: RotationFrame, point: Point): Point {
  const angle = radians(-frame.degrees);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dx = point.x - frame.size.width / 2;
  const dy = point.y - frame.size.height / 2;
  return {
    x: frame.region.x + frame.region.width / 2 + dx * cos - dy * sin,
    y: frame.region.y + frame.region.height / 2 + dx * sin + dy * cos,
  };
}

export type Quad = readonly [Point, Point, Point, Point];

export function quadOfBox(box: OcrBox): Quad {
  return [
    { x: box.x, y: box.y },
    { x: box.x + box.width, y: box.y },
    { x: box.x + box.width, y: box.y + box.height },
    { x: box.x, y: box.y + box.height },
  ];
}

/** The four corners, in original pixels, of a box of the rotated canvas. */
export function quadFromRotated(frame: RotationFrame, box: OcrBox): Quad {
  const [a, b, c, d] = quadOfBox(box);
  return [pointFromRotated(frame, a), pointFromRotated(frame, b), pointFromRotated(frame, c), pointFromRotated(frame, d)];
}

/** The smallest axis-aligned box in original pixels that holds a box of the rotated canvas. */
export function boxFromRotated(frame: RotationFrame, box: OcrBox): OcrBox {
  const corners = quadFromRotated(frame, box);
  const left = Math.floor(Math.min(...corners.map((corner) => corner.x)) + ROUNDING_SLACK);
  const top = Math.floor(Math.min(...corners.map((corner) => corner.y)) + ROUNDING_SLACK);
  const right = Math.ceil(Math.max(...corners.map((corner) => corner.x)) - ROUNDING_SLACK);
  const bottom = Math.ceil(Math.max(...corners.map((corner) => corner.y)) - ROUNDING_SLACK);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function lineFromRotated(frame: RotationFrame, line: OcrLine): OcrLine {
  return {
    ...line,
    rotated: true,
    box: boxFromRotated(frame, line.box),
    chars: line.chars.map((char) => ({ ...char, box: boxFromRotated(frame, char.box) })),
  };
}

const ANGLE_STEP = 2;
const EDGE_FLOOR = 24;

/**
 * Direction of the dominant text lines in a grayscale patch, in degrees within (-90, 90],
 * measured clockwise from the horizontal. It maximises the spread of an edge-weighted
 * projection, so lines that share an orientation line up into a few sharp bands.
 * Null when the patch has no edges to project.
 */
export function estimateTextAngle(raster: GrayRaster): number | null {
  const { width, height, data } = raster;
  const xs: number[] = [];
  const ys: number[] = [];
  const weights: number[] = [];
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const index = y * width + x;
      const gradient = Math.abs((data[index + 1] ?? 0) - (data[index - 1] ?? 0)) + Math.abs((data[index + width] ?? 0) - (data[index - width] ?? 0));
      if (gradient < EDGE_FLOOR) continue;
      xs.push(x);
      ys.push(y);
      weights.push(gradient);
    }
  }
  if (weights.length === 0) return null;

  const span = Math.ceil(Math.hypot(width, height));
  let best: { degrees: number; score: number } | null = null;
  for (let degrees = -90 + ANGLE_STEP; degrees <= 90; degrees += ANGLE_STEP) {
    const angle = radians(degrees);
    const sin = Math.sin(angle);
    const cos = Math.cos(angle);
    const bands = new Float64Array(2 * span + 1);
    for (let index = 0; index < weights.length; index += 1) {
      const band = Math.round((ys[index] ?? 0) * cos - (xs[index] ?? 0) * sin) + span;
      bands[band] = (bands[band] ?? 0) + (weights[index] ?? 0);
    }
    const score = bands.reduce((sum, value) => sum + value * value, 0);
    if (!best || score > best.score) best = { degrees, score };
  }
  return best?.degrees ?? null;
}

/** The two clockwise turns that bring text of the given direction upright: as measured, and upside down. */
export function uprightTurns(textAngle: number): [number, number] {
  return [-textAngle, 180 - textAngle];
}

/**
 * The projection profile cannot tell a text line from a column of aligned edges, so the direction can be
 * off by a quarter turn. These are the two turns for that case.
 */
export function quarterTurns(textAngle: number): [number, number] {
  return [90 - textAngle, -90 - textAngle];
}

const clampTo = (value: number, limit: number): number => Math.min(limit, Math.max(0, value));

function clampBox(box: OcrBox, size: Size): OcrBox | null {
  const left = clampTo(box.x, size.width);
  const top = clampTo(box.y, size.height);
  const right = clampTo(box.x + box.width, size.width);
  const bottom = clampTo(box.y + box.height, size.height);
  return right > left && bottom > top ? { x: left, y: top, width: right - left, height: bottom - top } : null;
}

/** Keeps a mapped line inside the image; null when nothing of it is left. */
export function clampLine(line: OcrLine, size: Size): OcrLine | null {
  const box = clampBox(line.box, size);
  if (!box) return null;
  return {
    ...line,
    box,
    chars: line.chars.flatMap((char) => {
      const charBox = clampBox(char.box, size);
      return charBox ? [{ ...char, box: charBox }] : [];
    }),
  };
}

function area(box: OcrBox): number {
  return Math.max(0, box.width) * Math.max(0, box.height);
}

function overlapArea(a: OcrBox, b: OcrBox): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width > 0 && height > 0 ? width * height : 0;
}

/** Detected boxes that no reliable recognised line covers by at least half, largest first, without near-duplicates. */
export function unreadBoxes(detected: readonly OcrBox[], lines: readonly OcrLine[], limit: number): OcrBox[] {
  const unread = detected
    .filter((box) => area(box) > 0 && lines.filter((line) => line.confidence >= RELIABLE_CONFIDENCE).reduce((covered, line) => covered + overlapArea(box, line.box), 0) < area(box) / 2)
    .sort((a, b) => area(b) - area(a));
  const chosen: OcrBox[] = [];
  for (const box of unread) {
    if (chosen.length >= limit) break;
    if (chosen.some((other) => overlapArea(box, other) > area(box) / 2)) continue;
    chosen.push(box);
  }
  return chosen;
}

const compact = (text: string): string => text.replace(/[^\p{L}\p{N}]/gu, '');

/** Characters read, weighted by how sure the recogniser was. */
export const lineQuality = (line: OcrLine): number => line.confidence * compact(line.text).length;

const SAME_PLACE = 0.6;
const SHORTER_COVERED = 0.5;
/** A string shorter than this is contained in too many unrelated lines to count as a repeat by text alone. */
const MIN_REPEAT_CHARS = 4;

function repeats(a: OcrLine, b: OcrLine): boolean {
  const shared = overlapArea(a.box, b.box);
  if (shared === 0) return false;
  if (shared / (area(a.box) + area(b.box) - shared) >= SAME_PLACE) return true;
  const first = compact(a.text);
  const second = compact(b.text);
  const [short, long] = first.length <= second.length ? [first, second] : [second, first];
  if (short.length < MIN_REPEAT_CHARS || !long.includes(short)) return false;
  return shared / Math.min(area(a.box), area(b.box)) >= SHORTER_COVERED;
}

/** Under this a first-pass line is a guess, typically a slanted strip of background or of a tilted line read as noise. */
export const RELIABLE_CONFIDENCE = 0.7;
const ABSORBED_COVERED = 0.8;

function isAbsorbed(guess: OcrLine, recovered: OcrLine): boolean {
  return guess.confidence < RELIABLE_CONFIDENCE && recovered.confidence > guess.confidence && overlapArea(guess.box, recovered.box) / area(guess.box) >= ABSORBED_COVERED;
}

/**
 * Adds recovered lines to the first-pass lines. Every line already holding the same reading is
 * replaced by one line: the better reading, over the union of their boxes so nothing it covered is lost.
 */
export function mergeRecoveredLines(first: readonly OcrLine[], recovered: readonly OcrLine[]): OcrLine[] {
  let kept = [...first];
  for (const line of recovered) {
    const absorbed = line.rotated ? kept.filter((other) => isAbsorbed(other, line)) : [];
    if (absorbed.length > 0) kept = kept.filter((other) => !absorbed.includes(other));
    const twins = kept.filter((other) => repeats(line, other));
    const [firstTwin] = twins;
    const coverWholeLine = absorbed.some((member) => overlapArea(member.box, line.box) < area(member.box));
    const group = [line, ...twins];
    const winner = group.reduce((best, candidate) => (lineQuality(candidate) > lineQuality(best) ? candidate : best));
    const box = unionBoxes([...group, ...absorbed].map((member) => member.box)) ?? winner.box;
    const merged = {
      ...winner,
      box,
      ...(group.some((member) => member.rotated) ? { rotated: true } : {}),
      ...(coverWholeLine || group.some((member) => member.coverWholeLine) ? { coverWholeLine: true } : {}),
    };
    if (!firstTwin) {
      kept.push(absorbed.length > 0 ? merged : line);
      continue;
    }
    const position = kept.indexOf(firstTwin);
    kept = kept.filter((other) => !twins.includes(other));
    kept.splice(Math.min(position, kept.length), 0, merged);
  }
  return kept;
}
