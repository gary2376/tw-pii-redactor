import { BitmapWorkerClient, type BitmapWorker } from '../workers/bitmap-client.ts';
import type { FaceResult } from './types.ts';

export type FaceWorker = BitmapWorker<FaceResult, never>;

export interface FaceDetector {
  detect(bitmap: ImageBitmap): Promise<FaceResult>;
  /** Frees the model's memory. The next detect reloads it. */
  release(): void;
}

/** The model is 232 KB; a minute of silence means a stuck worker, not a slow load. */
export const FACE_IDLE_TIMEOUT_MS = 60_000;

const createBrowserWorker = (): FaceWorker =>
  new Worker(new URL('../workers/face-worker.ts', import.meta.url), { type: 'module' }) as FaceWorker;

export class FaceClient implements FaceDetector {
  private readonly client: BitmapWorkerClient<FaceResult>;

  constructor(createWorker: () => FaceWorker = createBrowserWorker, idleTimeoutMs = FACE_IDLE_TIMEOUT_MS) {
    this.client = new BitmapWorkerClient(createWorker, idleTimeoutMs, {
      workerError: '本機人臉偵測 Worker 發生錯誤。',
      timeout: '本機人臉偵測逾時。',
    });
  }

  detect(bitmap: ImageBitmap): Promise<FaceResult> {
    return this.client.request(bitmap, () => undefined);
  }

  release(): void {
    this.client.release();
  }
}
