interface WorkerSuccess<Result> {
  id: number;
  type: 'result';
  result: Result;
}

interface WorkerFailure {
  id: number;
  type: 'error';
  error: string;
}

interface WorkerProgress<Progress> {
  id: number;
  type: 'progress';
  message: Progress;
}

type WorkerResponse<Result, Progress> = WorkerSuccess<Result> | WorkerFailure | WorkerProgress<Progress>;

export interface BitmapWorker<Result, Progress> {
  addEventListener(type: 'message', listener: (event: MessageEvent<WorkerResponse<Result, Progress>>) => void): void;
  addEventListener(type: 'error' | 'messageerror', listener: () => void): void;
  postMessage(message: { id: number; bitmap: ImageBitmap }, transfer: Transferable[]): void;
  terminate(): void;
}

export interface ClientMessages {
  workerError: string;
  timeout: string;
}

interface Pending<Result, Progress> {
  resolve: (result: Result) => void;
  reject: (error: Error) => void;
  progress: (message: Progress) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * One lazily created worker that answers bitmap requests. Any failure, timeout or
 * silent worker terminates it and rejects every pending call; the next call rebuilds it.
 */
export class BitmapWorkerClient<Result, Progress = never> {
  private worker: BitmapWorker<Result, Progress> | null = null;
  private nextId = 1;
  private pending = new Map<number, Pending<Result, Progress>>();

  constructor(
    private readonly createWorker: () => BitmapWorker<Result, Progress>,
    private readonly idleTimeoutMs: number,
    private readonly messages: ClientMessages,
  ) {}

  request(bitmap: ImageBitmap, progress: (message: Progress) => void): Promise<Result> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      try {
        const worker = this.ensureWorker();
        this.pending.set(id, { resolve, reject, progress, timer: this.startTimer(worker) });
        worker.postMessage({ id, bitmap }, [bitmap]);
      } catch (error) {
        this.take(id);
        bitmap.close();
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  /** Terminates the worker so its WebAssembly memory is returned. The next request starts a fresh one. */
  release(): void {
    if (this.worker) this.fail(this.worker, new Error('worker released'));
  }

  private ensureWorker(): BitmapWorker<Result, Progress> {
    if (this.worker) return this.worker;
    const worker = this.createWorker();
    worker.addEventListener('message', (event) => {
      if (worker !== this.worker) return;
      const request = this.pending.get(event.data.id);
      if (!request) return;
      if (event.data.type === 'progress') {
        clearTimeout(request.timer);
        request.timer = this.startTimer(worker);
        request.progress(event.data.message);
        return;
      }
      if (event.data.type === 'error') {
        this.fail(worker, new Error(event.data.error));
        return;
      }
      this.take(event.data.id);
      request.resolve(event.data.result);
    });
    const fail = (): void => this.fail(worker, new Error(this.messages.workerError));
    worker.addEventListener('error', fail);
    worker.addEventListener('messageerror', fail);
    this.worker = worker;
    return worker;
  }

  private startTimer(worker: BitmapWorker<Result, Progress>): ReturnType<typeof setTimeout> {
    return setTimeout(() => this.fail(worker, new Error(this.messages.timeout)), this.idleTimeoutMs);
  }

  private take(id: number): Pending<Result, Progress> | undefined {
    const request = this.pending.get(id);
    if (request) clearTimeout(request.timer);
    this.pending.delete(id);
    return request;
  }

  private fail(worker: BitmapWorker<Result, Progress>, error: Error): void {
    if (worker !== this.worker) return;
    this.worker = null;
    worker.terminate();
    const requests = [...this.pending.values()];
    this.pending.clear();
    requests.forEach((request) => {
      clearTimeout(request.timer);
      request.reject(error);
    });
  }
}
