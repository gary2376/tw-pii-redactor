import type { FaceBox } from './types.ts';

/** The exported 2023mar model has a fixed 640 x 640 input. */
export const MODEL_INPUT = 640;
export const STRIDES = [8, 16, 32] as const;

/**
 * Below the OpenCV demo default of 0.9 on purpose: a missed face leaks identity while an extra
 * box costs one click to untick. 0.6 keeps recall high on small or soft faces.
 */
export const SCORE_THRESHOLD = 0.6;
/** OpenCV's default NMS overlap. */
export const NMS_IOU_THRESHOLD = 0.3;
/** OpenCV's default cap on candidates entering NMS. */
export const NMS_TOP_K = 5000;

export interface ScaleTensors {
  stride: number;
  cls: Float32Array;
  obj: Float32Array;
  bbox: Float32Array;
}

export interface RawOutput {
  data: unknown;
  dims: readonly number[];
}

export interface ImageSize {
  width: number;
  height: number;
}

/** Model-space box: pixels of the 640 x 640 input. */
export type ModelFace = FaceBox;

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/** Uniform scale that fits the image inside the model input. Small images are enlarged, which YuNet tolerates. */
export function letterboxScale(image: ImageSize): number {
  return MODEL_INPUT / Math.max(image.width, image.height);
}

/** The image occupies the top-left of the square input; the rest stays black. */
export function letterboxExtent(image: ImageSize): ImageSize {
  const scale = letterboxScale(image);
  return {
    width: Math.max(1, Math.min(MODEL_INPUT, Math.round(image.width * scale))),
    height: Math.max(1, Math.min(MODEL_INPUT, Math.round(image.height * scale))),
  };
}

/** RGBA pixels to the planar BGR float layout YuNet expects (0 to 255, no mean or scale), as OpenCV's blobFromImage with swapRB off. */
export function toBgrPlanes(rgba: Uint8ClampedArray | Uint8Array, size: ImageSize): Float32Array {
  const area = size.width * size.height;
  const planes = new Float32Array(3 * area);
  for (let index = 0; index < area; index += 1) {
    planes[index] = rgba[index * 4 + 2] ?? 0;
    planes[area + index] = rgba[index * 4 + 1] ?? 0;
    planes[2 * area + index] = rgba[index * 4] ?? 0;
  }
  return planes;
}

function float32Tensor(outputs: Readonly<Record<string, RawOutput | undefined>>, name: string, width: number, anchors: number): Float32Array {
  const output = outputs[name];
  const dims = [1, anchors, width];
  const shapeMatches = output !== undefined && output.dims.length === dims.length && dims.every((size, axis) => output.dims[axis] === size);
  if (!output || !shapeMatches || !(output.data instanceof Float32Array) || output.data.length !== anchors * width) {
    throw new Error(`人臉模型輸出 ${name} 不是預期的 float32、形狀 [${dims.join(', ')}]`);
  }
  return output.data;
}

/**
 * Validates the nine outputs decodeFaces reads (cls, obj, bbox at strides 8, 16, 32), each as float32
 * with dims exactly [1, anchors, width], and groups them by stride. The kps outputs are neither read nor checked.
 */
export function readScales(outputs: Readonly<Record<string, RawOutput | undefined>>): ScaleTensors[] {
  return STRIDES.map((stride) => {
    const anchors = (MODEL_INPUT / stride) ** 2;
    return {
      stride,
      cls: float32Tensor(outputs, `cls_${stride}`, 1, anchors),
      obj: float32Tensor(outputs, `obj_${stride}`, 1, anchors),
      bbox: float32Tensor(outputs, `bbox_${stride}`, 4, anchors),
    };
  });
}

/**
 * Anchor-free decode after OpenCV's FaceDetectorYN::postProcess. Each cell (row, col) of a stride
 * grid predicts the box center as an offset in cells and the size as exp() in cells, all times the
 * stride. The score is sqrt(clamp(cls) * clamp(obj)) and only scores strictly above the threshold
 * survive, as in cv::dnn::NMSBoxes. Corner and size are truncated toward zero to integers, as OpenCV's
 * Rect2i(int(x), int(y), int(w), int(h)) does. Landmarks (kps) are not needed for masking.
 */
export function decodeFaces(scales: readonly ScaleTensors[], scoreThreshold = SCORE_THRESHOLD): ModelFace[] {
  const faces: ModelFace[] = [];
  for (const { stride, cls, obj, bbox } of scales) {
    const columns = MODEL_INPUT / stride;
    for (let index = 0; index < columns * columns; index += 1) {
      const score = Math.sqrt(clamp01(cls[index] ?? 0) * clamp01(obj[index] ?? 0));
      if (!(score > scoreThreshold)) continue;
      const row = Math.floor(index / columns);
      const column = index % columns;
      const centerX = (column + (bbox[index * 4] ?? 0)) * stride;
      const centerY = (row + (bbox[index * 4 + 1] ?? 0)) * stride;
      const width = Math.exp(bbox[index * 4 + 2] ?? 0) * stride;
      const height = Math.exp(bbox[index * 4 + 3] ?? 0) * stride;
      faces.push({ x: Math.trunc(centerX - width / 2), y: Math.trunc(centerY - height / 2), width: Math.trunc(width), height: Math.trunc(height), score });
    }
  }
  return faces;
}

function iou(a: FaceBox, b: FaceBox): number {
  const overlapWidth = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const overlapHeight = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  if (overlapWidth <= 0 || overlapHeight <= 0) return 0;
  const intersection = overlapWidth * overlapHeight;
  return intersection / (a.width * a.height + b.width * b.height - intersection);
}

/**
 * Greedy non-maximum suppression as cv::dnn::NMSBoxes: only the highest scoring `topK` candidates
 * are considered, highest score first with ties in scan order; a box overlapping a kept box by more
 * than the threshold is dropped. Difference kept on purpose: two identical zero-area boxes count as
 * disjoint here, where OpenCV's 0/0 overlap is NaN and drops one; a zero-area box masks nothing.
 */
export function nms(faces: readonly FaceBox[], iouThreshold = NMS_IOU_THRESHOLD, topK = NMS_TOP_K): FaceBox[] {
  const kept: FaceBox[] = [];
  [...faces].sort((a, b) => b.score - a.score).slice(0, topK).forEach((candidate) => {
    if (kept.every((other) => iou(candidate, other) <= iouThreshold)) kept.push(candidate);
  });
  return kept;
}

/** Model-space boxes back to image pixels, clipped to the image. Boxes with no area left are dropped. */
export function toImageSpace(faces: readonly ModelFace[], image: ImageSize): FaceBox[] {
  const scale = letterboxScale(image);
  return faces.flatMap((face) => {
    const left = Math.max(0, face.x / scale);
    const top = Math.max(0, face.y / scale);
    const right = Math.min(image.width, (face.x + face.width) / scale);
    const bottom = Math.min(image.height, (face.y + face.height) / scale);
    return right > left && bottom > top ? [{ x: left, y: top, width: right - left, height: bottom - top, score: face.score }] : [];
  });
}

export function facesFromOutputs(outputs: Readonly<Record<string, RawOutput | undefined>>, image: ImageSize): FaceBox[] {
  return toImageSpace(nms(decodeFaces(readScales(outputs))), image);
}
