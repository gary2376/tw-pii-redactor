import { FACE_FAILED } from './image-recognition.ts';
import { isLowConfidence } from './pii-labels.ts';

export const PARTIAL_RECOGNITION = '部分文字未能完成辨識；請自行檢查圖片，需要時用手動畫框遮蔽。';

export function partialZipWarning(count: number): string {
  return count > 0 ? `有 ${count} 張${PARTIAL_RECOGNITION}` : '';
}

export interface DetectOutcome {
  /** Boxes the run suggested. */
  count: number;
  usedCache: boolean;
  faces: number;
  faceModelFailed: boolean;
  partial?: boolean;
}

/** The status line after auto-detect. An empty result says so and points to manual boxes, in one sentence. */
export function autoDetectSummary({ count, usedCache, faces, faceModelFailed, partial }: DetectOutcome): string {
  const warning = (faceModelFailed ? FACE_FAILED : '') + (partial ? PARTIAL_RECOGNITION : '');
  if (count === 0) return `辨識完成，沒有偵測到需要打碼的內容；請自行檢查圖片，需要時用手動畫框遮蔽。${warning}`;
  const parts = [
    faces > 0 ? `${faces} 個人臉` : '',
  ].filter(Boolean);
  return `${usedCache ? '已使用這張圖的既有辨識結果' : '自動辨識完成'}，產生 ${count} 個建議框${parts.length > 0 ? `（其中 ${parts.join('、')}）` : ''}；請逐框確認。${warning}`;
}

/** Download needs at least one box to apply and no other task holding the image. */
export const downloadAvailable = (busy: boolean, enabledBoxes: number): boolean => !busy && enabledBoxes > 0;

export interface ReviewCounts {
  enabled: number;
  disabled: number;
  manual: number;
  /** Enabled automatic boxes the detector itself marked low-confidence. */
  lowConfidence: number;
}

/** What the user is about to export: how many boxes, and which of them deserve one more look. */
export function reviewCounts(boxes: readonly { source: string; enabled: boolean; confidence?: number }[]): ReviewCounts {
  const enabled = boxes.filter((box) => box.enabled);
  return {
    enabled: enabled.length,
    disabled: boxes.length - enabled.length,
    manual: enabled.filter((box) => box.source === 'manual').length,
    lowConfidence: enabled.filter((box) => box.source === 'automatic' && box.confidence !== undefined && isLowConfidence(box.confidence)).length,
  };
}

export function reviewSummary({ enabled, disabled, manual, lowConfidence }: ReviewCounts): string {
  if (enabled === 0) return '';
  const notes = [
    `已啟用 ${enabled} 個框${manual > 0 ? `（手動 ${manual}）` : ''}`,
    lowConfidence > 0 ? `${lowConfidence} 個低信心，請再看一眼` : '',
    disabled > 0 ? `${disabled} 個已取消，不會遮蔽` : '',
  ].filter(Boolean);
  return `下載前檢查：${notes.join('；')}。自動偵測不保證找全，請放大預覽確認沒有漏掉。`;
}
