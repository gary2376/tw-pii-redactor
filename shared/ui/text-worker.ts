import { detect } from '../core/detectors/index.ts';

interface DetectionRequest {
  id: number;
  text: string;
}

self.addEventListener('message', (event: MessageEvent<DetectionRequest>) => {
  const { id, text } = event.data;
  try {
    self.postMessage({ id, text, spans: detect(text) });
  } catch (error) {
    const message = error instanceof Error ? error.message : '未知錯誤';
    self.postMessage({ id, text, error: message });
  }
});
