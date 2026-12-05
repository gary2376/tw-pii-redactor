import './ort-env.ts';
import { PaddleOcrService } from 'ppu-paddle-ocr/web';
import { normalizeOcrLine, unionBoxes } from '../ocr/geometry.ts';
import { rescueWithoutRisk } from '../ocr/rescue.ts';
import { createRescueIo } from '../ocr/rescue-io.ts';
import type { RescueEnvironment } from '../ocr/rescue-io.ts';
import type { OcrLine, OcrProgress, OcrResult } from '../ocr/types.ts';

interface OcrRequest {
  id: number;
  bitmap: ImageBitmap;
}

const service = new PaddleOcrService({
  model: {
    detection: '/models/ppocrv6-tiny/det.ort',
    recognition: '/models/ppocrv6-tiny/rec.ort',
    charactersDictionary: '/models/ppocrv6-tiny/dict.txt',
  },
  detection: { maxSideLength: 1920 },
  recognition: { maxCropSourceSideLength: 2048, recBatchSize: 1, mainThreadYieldMs: 0, charactersDictionary: [] },
  session: {
    executionProviders: ['wasm'],
    executionMode: 'sequential',
    interOpNumThreads: 1,
    intraOpNumThreads: 1,
    graphOptimizationLevel: 'all',
  },
  processing: { engine: 'canvas-native' },
});

let ready: Promise<void> | null = null;

function initialize(): Promise<void> {
  ready ??= service.initialize().catch((error: unknown) => {
    ready = null;
    throw error;
  });
  return ready;
}

function linesOf(recognized: Awaited<ReturnType<typeof service.recognize>>): OcrLine[] {
  return recognized.lines.flatMap((items) => {
    const text = items.map((item) => item.text).join(' ');
    const box = unionBoxes(items.map((item) => item.box));
    if (!text || !box) return [];
    const confidence = items.reduce((sum, item) => sum + item.confidence, 0) / items.length;
    return [normalizeOcrLine(text, box, confidence)];
  });
}

function rescueEnvironment(id: number, source: OffscreenCanvas): RescueEnvironment<OffscreenCanvas> {
  return {
    source,
    createScratch(width, height) {
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('瀏覽器無法建立 OCR 畫布');
      return { canvas, context };
    },
    detect: async () => (await service.detect(source)).boxes,
    recognize: async (canvas) => linesOf(await service.recognize(canvas)),
    keepAlive: () => progress(id, '正在辨識圖片文字…'),
  };
}

function progress(id: number, message: OcrProgress): void {
  self.postMessage({ id, type: 'progress', message });
}

self.addEventListener('message', async (event: MessageEvent<OcrRequest>) => {
  const { id, bitmap } = event.data;
  let canvas: OffscreenCanvas | undefined;
  try {
    canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    if (!ready) progress(id, '正在載入本機辨識模型（約 21 MB）…');
    await initialize();
    progress(id, '正在辨識圖片文字…');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('瀏覽器無法建立 OCR 畫布');
    context.drawImage(bitmap, 0, 0);
    const firstPass = linesOf(await service.recognize(canvas));
    const source = canvas;
    const rescued = await rescueWithoutRisk(firstPass, source, () => createRescueIo(rescueEnvironment(id, source)));
    if (rescued.failures > 0) progress(id, '傾斜文字救援失敗，已保留第一遍辨識結果。');
    const lines = rescued.lines;
    const result: OcrResult = { lines, width: canvas.width, height: canvas.height, ...(rescued.failures > 0 ? { partial: true } : {}) };
    self.postMessage({ id, type: 'result', result });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    self.postMessage({
      id,
      type: 'error',
      error: `無法載入或執行本機 OCR（${detail}）；仍可使用手動畫框。`,
    });
  } finally {
    bitmap.close();
    if (canvas) {
      canvas.width = 1;
      canvas.height = 1;
    }
  }
});
