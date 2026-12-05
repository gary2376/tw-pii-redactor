import type { FaceBox } from './types.ts';
import { MODEL_INPUT, NMS_IOU_THRESHOLD } from './yunet.ts';

export interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** One whole-image pass plus the tiles; each pass costs one 640 x 640 inference. */
export const MAX_FACE_PASSES = 17;
/** Up to this size the single pass shrinks the image by at most about a fifth, so tiles would add nothing. */
const SINGLE_PASS_LIMIT = 800;
const TILE_OVERLAP = 0.25;
const TILE_GROWTH = 1.25;
const CONTAINED_SHARE = 0.8;
/**
 * Native-size tiles see cartoon stickers and printed emblems as faces at 0.61 to 0.67 where real small faces
 * score 0.74 and up (measured on the local sets), so a tile detection needs more than the whole-image 0.6.
 */
export const TILE_SCORE_MIN = 0.7;

/** A face box tagged with the pass that found it; `cut` marks a tile box that touches an edge where the tile ends inside the image. */
export interface PassFace extends FaceBox {
  pass: number;
  cut: boolean;
}

/** Share of the smaller box that must lie inside the other when a tile cut one of them: a cut leaves only a sliver of the face. */
const CUT_SHARED_SHARE = 0.25;
const EDGE_TOUCH_PX = 4;

const touchesInnerEdge = (face: FaceBox, region: Region, image: { width: number; height: number }): boolean =>
  (region.x > 0 && face.x - region.x <= EDGE_TOUCH_PX)
  || (region.y > 0 && face.y - region.y <= EDGE_TOUCH_PX)
  || (region.x + region.width < image.width && region.x + region.width - (face.x + face.width) <= EDGE_TOUCH_PX)
  || (region.y + region.height < image.height && region.y + region.height - (face.y + face.height) <= EDGE_TOUCH_PX);

/** The faces a pass contributes: the whole-image pass (0) keeps the model threshold, a tile pass the stricter one. */
export function passFaces(faces: readonly FaceBox[], pass: number, region: Region, image: { width: number; height: number }): PassFace[] {
  const tile = pass > 0;
  return faces
    .filter((face) => !tile || face.score >= TILE_SCORE_MIN)
    .map((face) => ({ ...face, pass, cut: tile && touchesInnerEdge(face, region, image) }));
}

const positions = (extent: number, tile: number): number[] => {
  if (extent <= tile) return [0];
  const count = Math.ceil((extent - tile) / (tile * (1 - TILE_OVERLAP))) + 1;
  return Array.from({ length: count }, (_, index) => Math.round((index * (extent - tile)) / (count - 1)));
};

/**
 * The model sees 640 pixels whatever the image size, so a phone screenshot shrinks to a third and an
 * avatar or a passport thumbnail loses its face. After the whole-image pass, native-size tiles with a
 * quarter overlap look at the pixels as they are. A tile grows only when the grid would pass the cap.
 */
export function facePasses(image: { width: number; height: number }): Region[] {
  const whole: Region = { x: 0, y: 0, width: image.width, height: image.height };
  if (Math.max(image.width, image.height) <= SINGLE_PASS_LIMIT) return [whole];
  let tile = MODEL_INPUT;
  for (;;) {
    const columns = positions(image.width, tile);
    const rows = positions(image.height, tile);
    if (columns.length * rows.length + 1 <= MAX_FACE_PASSES || tile >= Math.max(image.width, image.height)) {
      const width = Math.min(tile, image.width);
      const height = Math.min(tile, image.height);
      return [whole, ...rows.flatMap((y) => columns.map((x) => ({ x, y, width, height })))];
    }
    tile = Math.ceil(tile * TILE_GROWTH);
  }
}

const area = (box: FaceBox): number => box.width * box.height;

function overlap(a: FaceBox, b: FaceBox): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width > 0 && height > 0 ? width * height : 0;
}

function union(a: FaceBox, b: FaceBox): FaceBox {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y, score: Math.max(a.score, b.score) };
}

type Tagged = FaceBox & { pass?: number; cut?: boolean };

/** `a` is the incoming box, `b` the kept one. */
const isSameFace = (a: Tagged, b: Tagged): boolean => {
  const shared = overlap(a, b);
  if (shared / (area(a) + area(b) - shared) > NMS_IOU_THRESHOLD) return true;
  if (area(a) <= area(b) && shared / area(a) > CONTAINED_SHARE) return true;
  return (a.pass ?? 0) !== (b.pass ?? 0) && Boolean(a.cut || b.cut) && shared / Math.min(area(a), area(b)) > CUT_SHARED_SHARE;
};

/**
 * A face found by two passes is one face: a box that overlaps a better one a lot, or lies mostly inside it, joins it.
 * A tile cuts a face at its edge, so across two passes a cut fragment that shares a quarter of its area with another
 * box joins it too. The joined box is the union, never the smaller one, because a pass at another scale may draw the
 * same face tighter and an uncovered edge of a face is the error that leaks identity.
 */
export function mergeFaces(faces: readonly Tagged[]): FaceBox[] {
  const kept: Tagged[] = [];
  for (const candidate of [...faces].sort((a, b) => b.score - a.score)) {
    const index = kept.findIndex((other) => isSameFace(candidate, other));
    const match = kept[index];
    if (match) kept[index] = { ...union(match, candidate), pass: match.pass, cut: Boolean(match.cut && candidate.cut) };
    else kept.push(candidate);
  }
  return kept.map(({ x, y, width, height, score }) => ({ x, y, width, height, score }));
}
