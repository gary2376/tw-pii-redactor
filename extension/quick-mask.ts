import { detect } from '../shared/core/detectors/index.ts';
import { maskTextBySpans } from '../shared/ui/mask.ts';
import { piiTypeLabel } from '../shared/ui/pii-labels.ts';

// ponytail: 小卡片與彈窗在主執行緒偵測，用長度上限代替 Worker 逾時（ADR 0034）；更長的交給工作區。
export const QUICK_LIMIT = 20_000;

export interface QuickResult {
  masked: string;
  /** 例如「手機號碼 ×2」，依第一次出現的順序。 */
  summary: string[];
  count: number;
}

export function quickMask(text: string): QuickResult {
  const spans = detect(text);
  const counts = new Map<string, number>();
  spans.forEach((span) => counts.set(piiTypeLabel(span.type), (counts.get(piiTypeLabel(span.type)) ?? 0) + 1));
  return {
    masked: maskTextBySpans(text, spans.map((span) => ({ ...span, selected: true })), 'tag', piiTypeLabel),
    summary: [...counts].map(([label, count]) => `${label} ×${count}`),
    count: spans.length,
  };
}

/** 第一次按只換成確認文字，第二次按才執行（ADR 0036 的「匯出前確認」在小卡片上的形式）。 */
export function twoStep(button: HTMLButtonElement, confirmLabel: string, run: () => void): () => void {
  const label = button.textContent ?? '';
  const reset = (): void => { button.textContent = label; delete button.dataset.armed; };
  button.addEventListener('click', (event) => {
    if (!event.isTrusted) return;
    if (button.dataset.armed === undefined) {
      button.dataset.armed = '';
      button.textContent = confirmLabel;
      return;
    }
    reset();
    run();
  });
  return reset;
}
