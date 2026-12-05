import {
  clampLine,
  fitsRotatedBudget,
  lineFromRotated,
  lineQuality,
  mergeRecoveredLines,
  quarterTurns,
  rotationFrame,
  unreadBoxes,
  uprightTurns,
  type RotationFrame,
} from './tilt.ts';
import type { OcrBox, OcrLine } from './types.ts';

export const RESCUE_MAX_REGIONS = 8;
/** Smaller unread boxes are icons, bullets and specks, not a tilted line of text. */
export const RESCUE_MIN_REGION_AREA = 1600;
const REGION_MARGIN = 0.25;
/** A turned-around reading of background or upright text still scores 0.5 to 0.9, so only confident lines are taken. */
export const RESCUE_MIN_CONFIDENCE = 0.85;
/** Text within this many degrees of horizontal reads as the first pass already did, upright or upside down gives no new reading. */
export const NEGLIGIBLE_TILT = 4;

export interface RescueIo {
  /** Boxes the detector finds on the original image, in original pixels. */
  detect(): Promise<OcrBox[]>;
  /** Direction of the text inside a region of the original image, clockwise degrees from the horizontal, or null. */
  textAngle(region: OcrBox): number | null;
  /** Recognises the region drawn rotated by `frame`, returning lines in the rotated canvas. */
  readRotated(frame: RotationFrame): Promise<OcrLine[]>;
  /** Called before each slow step so the caller can show that the worker is still busy. */
  keepAlive(): void;
}

export interface RescueResult {
  lines: OcrLine[];
  /** Steps that threw; the lines found before them are kept. */
  failures: number;
}

interface Size {
  width: number;
  height: number;
}

export function paddedRegion(box: OcrBox, size: Size): OcrBox | null {
  const marginX = Math.round(box.width * REGION_MARGIN);
  const marginY = Math.round(box.height * REGION_MARGIN);
  const x = Math.max(0, box.x - marginX);
  const y = Math.max(0, box.y - marginY);
  const width = Math.min(size.width, box.x + box.width + marginX) - x;
  const height = Math.min(size.height, box.y + box.height + marginY) - y;
  return width >= 1 && height >= 1 ? { x, y, width, height } : null;
}

const total = (lines: readonly OcrLine[]): number => lines.reduce((sum, line) => sum + lineQuality(line), 0);

async function readTurns(region: OcrBox, turns: readonly number[], io: RescueIo, onFailure: () => void): Promise<OcrLine[]> {
  let best: OcrLine[] = [];
  for (const turn of turns) {
    const frame = rotationFrame(region, turn);
    if (!fitsRotatedBudget(frame)) continue;
    try {
      const lines = (await io.readRotated(frame))
        .filter((line) => line.confidence >= RESCUE_MIN_CONFIDENCE)
        .map((line) => lineFromRotated(frame, line));
      if (total(lines) > total(best)) best = lines;
    } catch {
      onFailure();
    }
  }
  return best;
}

/**
 * Second chance for text the detector located but the recogniser returned nothing for, which is
 * what tilted text looks like: ppu-paddle-ocr crops axis-aligned boxes, so a diagonal line arrives
 * as a slanted strip mixed with background. Every large unread box is turned upright by its own
 * measured direction (and upside down; a quarter turn off only if both are empty), the better
 * reading is kept, and its lines are mapped back to the original image and kept inside it.
 * A failing step costs only itself: the first pass and whatever was merged so far are returned.
 */
export async function rescueTiltedLines(firstPass: readonly OcrLine[], size: Size, io: RescueIo): Promise<RescueResult> {
  let merged = [...firstPass];
  let failures = 0;
  const markFailure = (): void => { failures += 1; };
  let regions: OcrBox[];
  try {
    io.keepAlive();
    const detected = (await io.detect()).filter((box) => box.width * box.height >= RESCUE_MIN_REGION_AREA);
    regions = unreadBoxes(detected, firstPass, RESCUE_MAX_REGIONS).flatMap((box) => paddedRegion(box, size) ?? []);
  } catch {
    return { lines: merged, failures: 1 };
  }
  for (const region of regions) {
    try {
      io.keepAlive();
      const angle = io.textAngle(region);
      if (angle === null || Math.abs(angle) < NEGLIGIBLE_TILT) continue;
      let found = await readTurns(region, uprightTurns(angle), io, markFailure);
      if (found.length === 0) found = await readTurns(region, quarterTurns(angle), io, markFailure);
      merged = mergeRecoveredLines(merged, found.flatMap((line) => clampLine(line, size) ?? []));
    } catch {
      failures += 1;
    }
  }
  return { lines: merged, failures };
}

/** Like rescueTiltedLines, but a failure to even build the canvas side also leaves the first pass intact. */
export async function rescueWithoutRisk(firstPass: readonly OcrLine[], size: Size, createIo: () => RescueIo): Promise<RescueResult> {
  try {
    return await rescueTiltedLines(firstPass, size, createIo());
  } catch {
    return { lines: [...firstPass], failures: 1 };
  }
}
