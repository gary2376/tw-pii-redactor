import './popup.css';
import './consent.css';
import { requiredElement } from '../shared/ui/dom.ts';
import { CONSENT_KEY, onConsentRevoked, requireConsent } from './consent.ts';
import type { Message, Reply } from './messages.ts';
import { QUICK_LIMIT, quickMask, twoStep } from './quick-mask.ts';

const main = requiredElement<HTMLElement>('main');
const source = requiredElement<HTMLTextAreaElement>('#quick-text');
const masked = requiredElement<HTMLTextAreaElement>('#quick-masked');
const result = requiredElement<HTMLDivElement>('#result');
const status = requiredElement<HTMLParagraphElement>('#status');
const copy = requiredElement<HTMLButtonElement>('#copy');

const send = (message: Message): Promise<Reply> => chrome.runtime.sendMessage(message);

let withdrawing = false;
onConsentRevoked(() => {
  main.inert = true;
  if (!withdrawing) location.reload();
});

/** 同意之前不掛任何事件：打字、貼上、按鈕都不會處理內容。 */
function start(): void {
  // 側邊欄必須在點擊當下同步開啟，所以視窗編號要先取好
  let windowId: number = chrome.windows.WINDOW_ID_CURRENT;
  void chrome.windows.getCurrent().then((current) => { windowId = current.id ?? windowId; });

  requiredElement<HTMLButtonElement>('#capture').addEventListener('click', async () => {
    status.textContent = '正在截圖…';
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.id === undefined) throw new Error('找不到作用中分頁');
      const reply = await send({ kind: 'capture', tabId: tab.id, windowId: tab.windowId });
      if (reply.ok) window.close();
      else status.textContent = reply.error ?? '截圖失敗，請再試一次。';
    } catch {
      status.textContent = '截圖失敗，請再試一次。';
    }
  });

  requiredElement<HTMLButtonElement>('#side-panel').addEventListener('click', () => {
    chrome.sidePanel.open({ windowId }).then(() => window.close(), () => { status.textContent = '無法開啟側邊欄。'; });
  });

  requiredElement<HTMLButtonElement>('#workspace').addEventListener('click', () => {
    const handoff = source.value ? { kind: 'text' as const, text: source.value } : undefined;
    void send({ kind: 'open', ...(handoff && { handoff }) }).then(
      (reply) => { if (reply.ok) window.close(); else status.textContent = '無法開啟工作區，請再按一次。'; },
      () => { status.textContent = '無法開啟工作區，請再按一次。'; },
    );
  });

  const revoke = requiredElement<HTMLButtonElement>('#revoke-consent');
  revoke.addEventListener('click', async () => {
    withdrawing = revoke.disabled = true;
    try {
      await chrome.storage.local.remove(CONSENT_KEY);
      window.close();
    } catch {
      withdrawing = revoke.disabled = false;
      status.textContent = '無法撤回同意，請再按一次。';
    }
  });

  const disarm = twoStep(copy, '我看過了，確定複製', () => {
    const copied = masked.value;
    navigator.clipboard.writeText(copied).then(
      () => { status.textContent = masked.value === copied ? '已複製遮蔽後文字。' : '剪貼簿是修改前的版本，請再複製一次。'; },
      () => { masked.select(); status.textContent = '無法自動複製；請按 Ctrl／Cmd＋C。'; },
    );
  });

  source.addEventListener('input', () => {
    disarm();
    const text = source.value;
    const usable = text.trim() !== '' && text.length <= QUICK_LIMIT;
    result.hidden = !usable;
    if (!usable) {
      masked.value = '';
      status.textContent = text.length > QUICK_LIMIT ? '文字太長，請按「圖片／完整工作區」處理。' : '';
      return;
    }
    const found = quickMask(text);
    masked.value = found.masked;
    status.textContent = found.count === 0 ? '未偵測到已支援的個資，仍請自己看一次。' : `遮蔽 ${found.count} 項：${found.summary.join('、')}`;
  });

  document.addEventListener('paste', (event) => {
    if (main.inert) return;
    const file = [...event.clipboardData?.items ?? []].find((item) => item.type.startsWith('image/'))?.getAsFile();
    if (!file) return;
    event.preventDefault();
    // 轉成 base64 後要塞得進擴充功能訊息上限（64 MiB）
    const failed = '圖片帶不過去，請按「圖片／完整工作區」後直接選檔。';
    if (file.size > 40 * 1024 * 1024) { status.textContent = '圖片太大，請按「圖片／完整工作區」後直接選檔。'; return; }
    const reader = new FileReader();
    reader.addEventListener('load', () => {
      send({ kind: 'open', handoff: { kind: 'image', dataUrl: String(reader.result) } }).then(
        (reply) => { if (reply.ok) window.close(); else status.textContent = failed; },
        () => { status.textContent = failed; },
      );
    });
    reader.addEventListener('error', () => { status.textContent = '讀不到剪貼簿的圖片，請再貼一次。'; });
    reader.readAsDataURL(file);
  });

  main.inert = false;
  source.focus();
}

void requireConsent().then(start);
