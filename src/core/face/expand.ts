/**
 * YuNet boxes are tight around eyes, nose and mouth. Hair, ears and the jaw line still
 * identify a person, so the mask grows beyond the detection: more above (hair) than below (chin),
 * and sideways for ears. Over-masking a face is the safe error.
 */
export const FACE_MARGIN = { side: 0.28, up: 0.4, down: 0.2 } as const;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Grows a face box by FACE_MARGIN (fractions of its width and height) and clips it to the image. */
export function expandFaceBox(face: Rect, image: { width: number; height: number }): Rect {
  const left = Math.max(0, face.x - face.width * FACE_MARGIN.side);
  const top = Math.max(0, face.y - face.height * FACE_MARGIN.up);
  const right = Math.min(image.width, face.x + face.width * (1 + FACE_MARGIN.side));
  const bottom = Math.min(image.height, face.y + face.height * (1 + FACE_MARGIN.down));
  return { x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}
