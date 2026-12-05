import { PRIVACY_POLICY_URL } from './privacy-policy.ts';

// 首次使用前的揭露與同意（Chrome 線上應用程式商店要求：處理資料前、在產品介面內、明確動作）。
// 改了處理的資料或用途，就把版本號加一，讓使用者重新看過並同意。
export const CONSENT_VERSION = 1;
export const CONSENT_KEY = 'consentVersion';

export type ConsentGrant = typeof CONSENT_VERSION | string;

export function isConsentGrant(value: unknown): value is ConsentGrant {
  return value === CONSENT_VERSION || (typeof value === 'string' && value.startsWith(`${CONSENT_VERSION}:`));
}

export async function readConsentGrant(): Promise<ConsentGrant | undefined> {
  try {
    const value: unknown = (await chrome.storage.local.get(CONSENT_KEY))[CONSENT_KEY];
    return isConsentGrant(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

export const hasConsent = async (): Promise<boolean> => (await readConsentGrant()) !== undefined;

export function onConsentRevoked(revoke: () => void): void {
  chrome.storage.onChanged.addListener((changes, area) => {
    const change = changes[CONSENT_KEY];
    if (area === 'local' && change && isConsentGrant(change.oldValue) && change.oldValue !== change.newValue) revoke();
  });
}

/**
 * 擴充功能頁面在掛任何輸入處理之前呼叫：已同意就立刻完成；否則用強制回應對話框擋住整頁，
 * 按同意才完成。「暫不使用」關掉視窗，這個 promise 就永遠不會完成。
 */
export async function requireConsent(): Promise<void> {
  if (await hasConsent()) return;
  const dialog = document.createElement('dialog');
  dialog.id = 'consent';
  dialog.className = 'consent';
  dialog.setAttribute('aria-labelledby', 'consent-title');
  const add = <K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text = ''): HTMLElementTagNameMap[K] => {
    const node = parent.appendChild(document.createElement(tag));
    node.textContent = text;
    return node;
  };
  add(dialog, 'h2', '同意在這台裝置上處理內容').id = 'consent-title';
  add(dialog, 'p', '「你看不到」會在你使用遮蔽功能時處理以下內容：');
  const list = add(dialog, 'ul');
  add(list, 'li', '你要求遮蔽的網頁選取文字或目前輸入框內容');
  add(list, 'li', '你在擴充功能輸入、貼上、選取或拖入的文字與圖片');
  add(list, 'li', '你使用截圖功能時，目前分頁看得到的畫面');
  add(dialog, 'p', '只用於偵測個資、顯示預覽，以及依你的操作取代、複製或下載遮蔽結果。內容在這台裝置上處理，暫存在記憶體，不會上傳、販售或分享。你下載的檔案與複製到剪貼簿的內容由你控制。擴充功能只儲存「你是否已同意」。');
  const policy = add(add(dialog, 'p'), 'a', '查看隱私權政策');
  policy.href = PRIVACY_POLICY_URL;
  policy.target = '_blank';
  policy.rel = 'noopener noreferrer';
  const failed = add(dialog, 'p');
  failed.setAttribute('role', 'alert');
  const actions = add(dialog, 'div');
  actions.className = 'consent-actions';
  const agree = add(actions, 'button', '我同意在裝置上處理上述內容');
  agree.type = 'button';
  agree.className = 'consent-agree';
  const decline = add(actions, 'button', '暫不使用');
  decline.type = 'button';
  decline.className = 'consent-decline';
  // Esc 不能略過這個畫面
  dialog.addEventListener('cancel', (event) => event.preventDefault());
  dialog.addEventListener('close', () => { if (dialog.isConnected) dialog.showModal(); });
  document.body.append(dialog);
  dialog.showModal();
  decline.focus();
  decline.addEventListener('click', () => window.close());
  await new Promise<void>((resolve) => {
    agree.addEventListener('click', () => {
      // 寫入途中不能再按「暫不使用」，否則視窗關了、同意卻仍被記下
      agree.disabled = decline.disabled = true;
      chrome.storage.local.set({ [CONSENT_KEY]: `${CONSENT_VERSION}:${crypto.randomUUID()}` }).then(() => {
        dialog.remove();
        resolve();
      }, () => {
        agree.disabled = decline.disabled = false;
        failed.textContent = '無法儲存同意紀錄，請再按一次。';
      });
    });
  });
}
