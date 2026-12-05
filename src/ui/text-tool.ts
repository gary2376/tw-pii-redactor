import { requiredElement } from './dom.ts';
import { confirmExport } from './export-confirm.ts';
import { MAX_MANUAL_RULE_LENGTH, MAX_MANUAL_RULES, MANUAL_CATEGORIES, type ManualCategory, type RuleRejection } from './manual-rules.ts';
import type { TextMaskStyle } from './mask.ts';
import { isLowConfidence, piiTypeLabel } from './pii-labels.ts';
import { PENDING_PREVIEW, TextDetectionController, type DetectionFailure } from './text-state.ts';

const REJECTION_MESSAGES: Readonly<Record<RuleRejection, string>> = {
  empty: '請先選取要遮蔽的文字，空白不算。',
  'too-long': `選取內容超過 ${MAX_MANUAL_RULE_LENGTH.toLocaleString('zh-TW')} 字，請分段選取。`,
  duplicate: '這段文字已經在自行加入的清單中。',
  limit: `自行加入最多 ${MAX_MANUAL_RULES} 項，請先移除不需要的項目。`,
};

const SHOWN_RULE_LENGTH = 80;
const FAILURE_MESSAGES: Readonly<Record<DetectionFailure, { badge: string; message: string }>> = {
  timeout: { badge: '偵測逾時', message: '偵測逾時，已重新啟動；請縮短文字或手動遮蔽' },
  unavailable: { badge: '偵測無法啟動', message: '偵測逾時且無法重新啟動，請重新整理頁面；也可手動遮蔽' },
};
const NO_MATCHING_RULE_NOTE = '沒有任何已勾選的自行加入遮蔽符合目前的文字，所以沒有預覽可複製';
const MANUAL_ONLY_NOTE = '預覽只套用自行加入的遮蔽，沒有自動偵測';

const categoryChoice = (category: ManualCategory): string => MANUAL_CATEGORIES.find((entry) => entry.value === category)?.choice ?? category;

export function initTextTool(announce: (message: string) => void): void {
  const source = requiredElement<HTMLTextAreaElement>('#source-text');
  const preview = requiredElement<HTMLTextAreaElement>('#masked-preview');
  const results = requiredElement<HTMLDivElement>('#detection-results');
  const summary = requiredElement<HTMLParagraphElement>('#detection-summary');
  const status = requiredElement<HTMLSpanElement>('#detection-state');
  const count = requiredElement<HTMLSpanElement>('#text-count');
  const empty = requiredElement<HTMLDivElement>('#text-empty');
  const insertSample = requiredElement<HTMLButtonElement>('#insert-sample');
  const copyButton = requiredElement<HTMLButtonElement>('#copy-masked');
  const undoButton = requiredElement<HTMLButtonElement>('#undo-text');
  const redoButton = requiredElement<HTMLButtonElement>('#redo-text');
  const styleFieldset = requiredElement<HTMLFieldSetElement>('#mask-style-fields');
  const styleInputs = [...document.querySelectorAll<HTMLInputElement>('input[name="mask-style"]')];
  const categorySelect = requiredElement<HTMLSelectElement>('#manual-category');
  const maskSelection = requiredElement<HTMLButtonElement>('#mask-selection');
  const manualMessage = requiredElement<HTMLParagraphElement>('#manual-message');
  const controller = new TextDetectionController(
    () => new Worker(new URL('./text-worker.ts', import.meta.url), { type: 'module' }),
    handleAcceptedResponse,
    handleFailure,
  );
  const detection = controller.state;

  function syncControls(): void {
    styleFieldset.disabled = !detection.canUseOutput;
    copyButton.disabled = !detection.canUseOutput;
    undoButton.disabled = !detection.canUndo;
    redoButton.disabled = !detection.canRedo;
    styleInputs.forEach((input) => { input.checked = input.value === detection.style; });
  }

  function updatePreview(): void {
    const masked = detection.maskedText(piiTypeLabel);
    preview.value = masked ?? (detection.status === 'pending' ? PENDING_PREVIEW : '');
    syncControls();
  }

  function syncSelection(): void {
    maskSelection.disabled = source.selectionStart === source.selectionEnd;
  }

  function manualItem(rule: { text: string; category: ManualCategory; selected: boolean }, index: number, occurrences: number): HTMLLIElement {
    const shown = rule.text.length > SHOWN_RULE_LENGTH ? `${rule.text.slice(0, SHOWN_RULE_LENGTH)}…` : rule.text;
    const item = document.createElement('li');
    item.className = 'manual-item';
    item.dataset.selected = String(rule.selected);
    const label = document.createElement('label');
    label.className = 'detection-item';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = rule.selected;
    checkbox.setAttribute('aria-label', `遮蔽自行加入的${categoryChoice(rule.category)}：${shown}`);
    checkbox.addEventListener('change', () => {
      if (!detection.setManualSelected(index, checkbox.checked)) return;
      item.dataset.selected = String(checkbox.checked);
      updatePreview();
    });
    const details = document.createElement('span');
    details.className = 'detection-details';
    const heading = document.createElement('span');
    heading.className = 'detection-heading';
    const type = document.createElement('span');
    type.className = 'type-label';
    type.textContent = categoryChoice(rule.category);
    const found = document.createElement('span');
    found.className = 'confidence';
    found.textContent = `自行加入 · ${occurrences} 處`;
    heading.append(type, found);
    const value = document.createElement('span');
    value.className = 'detected-value';
    value.textContent = shown;
    details.append(heading, value);
    label.append(checkbox, details);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'secondary-button';
    remove.textContent = '移除';
    remove.setAttribute('aria-label', `移除自行加入的遮蔽：${shown}`);
    remove.addEventListener('click', () => {
      if (!detection.removeManualRule(index)) return;
      manualMessage.textContent = '';
      showSummary();
      renderResults();
      updatePreview();
      (results.querySelector<HTMLElement>('.manual-item input') ?? source).focus();
    });
    item.append(label, remove);
    return item;
  }

  function renderResults(): void {
    results.replaceChildren();
    if (!(detection.canUseResults || detection.failed) || (detection.spans.length === 0 && detection.manualRules.length === 0)) {
      const item = document.createElement('p');
      item.className = 'no-results';
      item.textContent = detection.status === 'pending'
        ? '新偵測尚未完成，舊結果已失效。'
        : detection.failed
          ? '偵測未完成，沒有自動偵測結果；可選取文字後手動遮蔽。'
          : detection.text && detection.status === 'ready'
            ? '這段文字未偵測到已支援的個資，仍請人工檢查。'
            : '偵測結果會顯示在這裡。';
      results.append(item);
      return;
    }
    const list = document.createElement('ul');
    list.className = 'detection-list';
    detection.spans.forEach((span, index) => {
      const item = document.createElement('li');
      const label = document.createElement('label');
      label.className = 'detection-item';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = detection.selected[index] ?? false;
      checkbox.setAttribute('aria-label', `遮蔽${piiTypeLabel(span.type)}：${span.text}`);
      checkbox.addEventListener('change', () => {
        if (!detection.setSelected(index, checkbox.checked)) return;
        item.dataset.selected = String(checkbox.checked);
        updatePreview();
      });
      const details = document.createElement('span');
      details.className = 'detection-details';
      const heading = document.createElement('span');
      heading.className = 'detection-heading';
      const type = document.createElement('span');
      type.className = 'type-label';
      type.textContent = piiTypeLabel(span.type);
      const confidence = document.createElement('span');
      const isLow = isLowConfidence(span.confidence);
      confidence.className = isLow ? 'confidence confidence-low' : 'confidence';
      confidence.textContent = `${isLow ? '低信心 · ' : ''}${Math.round(span.confidence * 100)}%`;
      heading.append(type, confidence);
      const value = document.createElement('span');
      value.className = 'detected-value';
      value.textContent = span.text;
      details.append(heading, value);
      label.append(checkbox, details);
      item.dataset.selected = String(checkbox.checked);
      item.append(label);
      list.append(item);
    });
    const counts = detection.manualCounts();
    detection.manualRules.forEach((rule, index) => list.append(manualItem(rule, index, counts[index] ?? 0)));
    results.append(list);
  }

  function queueDetection(): void {
    const text = source.value;
    count.textContent = `${text.length.toLocaleString('zh-TW')} 字`;
    manualMessage.textContent = '';
    const request = controller.queue(text);
    renderResults();
    updatePreview();
    if (!request) {
      summary.textContent = '尚未輸入文字';
      status.textContent = '等待輸入';
      status.dataset.state = 'idle';
      results.setAttribute('aria-busy', 'false');
      empty.hidden = false;
      return;
    }
    empty.hidden = true;
    const isLarge = text.length >= 100_000;
    results.setAttribute('aria-busy', 'true');
    status.dataset.state = 'working';
    status.textContent = isLarge ? '大型文字處理中' : '偵測中';
    summary.textContent = isLarge ? '正在背景處理大型文字，舊結果已失效。' : '等待新預覽完成…';
  }

  function showReadySummary(): void {
    const automatic = detection.spans.length;
    const manual = detection.manualRules.length;
    const found = automatic === 0 ? '未偵測到已支援的個資' : `偵測到 ${automatic} 項`;
    summary.textContent = manual > 0 ? `${found}，自行加入 ${manual} 項，請逐項確認` : automatic === 0 ? found : `${found}，請逐項確認`;
  }

  function showFailedSummary(): void {
    const { message } = FAILURE_MESSAGES[detection.status === 'unavailable' ? 'unavailable' : 'timeout'];
    const manual = detection.manualRules.length;
    if (manual === 0) summary.textContent = message;
    else if (detection.hasMatchingManualRule) summary.textContent = `${message}。${MANUAL_ONLY_NOTE}（自行加入 ${manual} 項）`;
    else summary.textContent = `${message}。${NO_MATCHING_RULE_NOTE}`;
  }

  function showSummary(): void {
    if (detection.canUseResults) showReadySummary();
    else if (detection.failed) showFailedSummary();
  }

  function handleFailure(kind: DetectionFailure): void {
    const { badge, message } = FAILURE_MESSAGES[kind];
    results.setAttribute('aria-busy', 'false');
    status.textContent = badge;
    status.dataset.state = 'error';
    showFailedSummary();
    renderResults();
    updatePreview();
    announce(message);
  }

  function handleAcceptedResponse(): void {
    results.setAttribute('aria-busy', 'false');
    if (detection.status === 'error') {
      status.textContent = '偵測失敗';
      status.dataset.state = 'error';
      summary.textContent = `無法完成偵測：${detection.error}。請縮短文字後再試。`;
      renderResults();
      updatePreview();
      announce('文字偵測失敗，請縮短文字後再試。');
      return;
    }
    status.textContent = '偵測完成';
    status.dataset.state = 'ready';
    showReadySummary();
    renderResults();
    updatePreview();
    announce(`文字偵測完成，共 ${detection.spans.length} 項。`);
  }

  source.addEventListener('input', () => {
    queueDetection();
    syncSelection();
  });
  ['select', 'keyup', 'mouseup', 'focus'].forEach((type) => source.addEventListener(type, syncSelection));
  document.addEventListener('selectionchange', () => {
    if (document.activeElement === source) syncSelection();
  });
  maskSelection.addEventListener('click', () => {
    const start = source.selectionStart;
    const end = source.selectionEnd;
    const added = detection.addManualRule(start, end, MANUAL_CATEGORIES.find((entry) => entry.value === categorySelect.value)?.value);
    if (!added.ok) {
      manualMessage.textContent = REJECTION_MESSAGES[added.reason];
      return;
    }
    const occurrences = detection.manualCounts()[detection.manualRules.length - 1] ?? 0;
    manualMessage.textContent = `已加入遮蔽，文字中共 ${occurrences} 處。`;
    categorySelect.value = 'other';
    source.focus();
    source.setSelectionRange(end, end);
    syncSelection();
    showSummary();
    renderResults();
    updatePreview();
  });
  styleInputs.forEach((input) => input.addEventListener('change', () => {
    if (input.checked && detection.setStyle(input.value as TextMaskStyle)) updatePreview();
  }));
  insertSample.addEventListener('click', () => {
    source.value = '合成客服紀錄：王小明的手機是 0912-345-678，信箱 example.user@example.com。';
    source.focus();
    queueDetection();
    syncSelection();
  });
  undoButton.addEventListener('click', () => {
    if (!detection.undo()) return;
    showSummary();
    renderResults();
    updatePreview();
    announce('已復原上一步遮蔽設定。');
  });
  redoButton.addEventListener('click', () => {
    if (!detection.redo()) return;
    showSummary();
    renderResults();
    updatePreview();
    announce('已重做遮蔽設定。');
  });
  copyButton.addEventListener('click', async () => {
    if (detection.maskedText(piiTypeLabel) === null) return;
    if (!await confirmExport()) return;
    // 確認期間遮蔽結果可能已變，確認後才取要複製的字串
    const masked = detection.maskedText(piiTypeLabel);
    if (masked === null) return;
    try {
      await navigator.clipboard.writeText(masked);
      announce('已複製遮蔽後文字。');
    } catch {
      preview.focus();
      preview.select();
      announce('瀏覽器無法自動複製；已選取預覽文字，請按 Ctrl+C 或 Command+C 複製。');
    }
  });
  renderResults();
  updatePreview();
}
