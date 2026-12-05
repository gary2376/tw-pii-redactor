import { BitmapWorkerClient, type BitmapWorker } from '../workers/bitmap-client.ts';
import type { OcrProgress, OcrResult } from './types.ts';

export type OcrWorker = BitmapWorker<OcrResult, OcrProgress>;

/** Silence limit per request. Progress messages restart it, so it bounds a stuck worker rather than a slow model load. */
export const OCR_IDLE_TIMEOUT_MS = 180_000;

const createBrowserWorker = (): OcrWorker =>
  new Worker(new URL('../workers/ocr-worker.ts', import.meta.url), { type: 'module' }) as OcrWorker;

export class OcrClient {
  private readonly client: BitmapWorkerClient<OcrResult, OcrProgress>;

  constructor(createWorker: () => OcrWorker = createBrowserWorker, idleTimeoutMs = OCR_IDLE_TIMEOUT_MS) {
    this.client = new BitmapWorkerClient(createWorker, idleTimeoutMs, {
      workerError: '本機 OCR Worker 發生錯誤；請改用手動畫框，或再按一次自動偵測重試。',
      timeout: '本機 OCR 辨識逾時；請改用手動畫框，或再按一次自動偵測重試。',
    });
  }

  recognize(bitmap: ImageBitmap, progress: (message: OcrProgress) => void): Promise<OcrResult> {
    return this.client.request(bitmap, progress);
  }
}
