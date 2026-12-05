export interface FaceBox {
  x: number;
  y: number;
  width: number;
  height: number;
  /** sqrt(cls * obj) of the best anchor, 0 to 1. */
  score: number;
}

/** Tight face boxes in the pixels of the bitmap that was analysed. `width` and `height` are that bitmap's size. */
export interface FaceResult {
  faces: FaceBox[];
  width: number;
  height: number;
}
