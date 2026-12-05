import * as ort from 'onnxruntime-web';
import './ort-env.ts';
import { facePasses, mergeFaces, passFaces, type PassFace, type Region } from '../face/tiles.ts';
import { facesFromOutputs, letterboxExtent, MODEL_INPUT, toBgrPlanes } from '../face/yunet.ts';
import type { FaceBox, FaceResult } from '../face/types.ts';

const MODEL_URL = '/models/face-yunet/face_detection_yunet_2023mar.onnx';

interface FaceRequest {
  id: number;
  bitmap: ImageBitmap;
}

let session: Promise<ort.InferenceSession> | null = null;

async function load(): Promise<ort.InferenceSession> {
  const response = await fetch(MODEL_URL);
  if (!response.ok) throw new Error(`人臉模型 ${response.status}`);
  return ort.InferenceSession.create(new Uint8Array(await response.arrayBuffer()), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
}

async function detectRegion(loaded: ort.InferenceSession, bitmap: ImageBitmap, region: Region): Promise<FaceBox[]> {
  const canvas = new OffscreenCanvas(MODEL_INPUT, MODEL_INPUT);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('瀏覽器無法建立人臉偵測畫布');
  const extent = letterboxExtent(region);
  context.fillStyle = '#000000';
  context.fillRect(0, 0, MODEL_INPUT, MODEL_INPUT);
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, region.x, region.y, region.width, region.height, 0, 0, extent.width, extent.height);
  const input = new ort.Tensor('float32', toBgrPlanes(context.getImageData(0, 0, MODEL_INPUT, MODEL_INPUT).data, { width: MODEL_INPUT, height: MODEL_INPUT }), [1, 3, MODEL_INPUT, MODEL_INPUT]);
  canvas.width = 1;
  canvas.height = 1;
  let outputs: Awaited<ReturnType<typeof loaded.run>> | undefined;
  try {
    outputs = await loaded.run({ input });
    return facesFromOutputs(outputs, region).map((face) => ({ ...face, x: face.x + region.x, y: face.y + region.y }));
  } finally {
    input.dispose();
    Object.values(outputs ?? {}).forEach((tensor) => tensor.dispose());
  }
}

async function detect(bitmap: ImageBitmap): Promise<FaceResult> {
  const loaded = await (session ??= load());
  const found: PassFace[] = [];
  for (const [index, region] of facePasses(bitmap).entries()) found.push(...passFaces(await detectRegion(loaded, bitmap, region), index, region, bitmap));
  return { faces: mergeFaces(found), width: bitmap.width, height: bitmap.height };
}

self.addEventListener('message', async (event: MessageEvent<FaceRequest>) => {
  const { id, bitmap } = event.data;
  try {
    self.postMessage({ id, type: 'result', result: await detect(bitmap) });
  } catch (error) {
    session = null;
    self.postMessage({ id, type: 'error', error: `無法載入或執行本機人臉偵測（${error instanceof Error ? error.message : String(error)}）` });
  } finally {
    bitmap.close();
  }
});
