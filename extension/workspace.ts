import '../shared/ui/styles.css';
import './workspace.css';
import './consent.css';
import { requiredElement } from '../shared/ui/dom.ts';
import { initImageTool } from '../shared/ui/image-tool.ts';
import { initShortcuts } from '../shared/ui/shortcuts.ts';
import { initTabs } from '../shared/ui/tabs.ts';
import { initTextTool } from '../shared/ui/text-tool.ts';
import { onConsentRevoked, requireConsent } from './consent.ts';
import { CAPTURE_RETRY_MESSAGE, type Message, type Reply } from './messages.ts';

const main = requiredElement<HTMLElement>('main');
const liveStatus = requiredElement<HTMLDivElement>('#live-status');
const announce = (message: string): void => {
  liveStatus.textContent = '';
  window.setTimeout(() => { liveStatus.textContent = message; }, 20);
};

function showStatus(message: string): void {
  requiredElement<HTMLParagraphElement>('#detection-summary').textContent = message;
  announce(message);
}

onConsentRevoked(() => {
  main.inert = true;
  location.reload();
});

/** connect-src 'self' 擋掉 fetch(data:)，所以自己解 base64。 */
function fileFromDataUrl(dataUrl: string): File {
  const [head = '', body = ''] = dataUrl.split(',', 2);
  const type = /^data:(image\/[\w.+-]+);base64$/.exec(head)?.[1] ?? 'image/png';
  const bytes = Uint8Array.from(atob(body), (character) => character.charCodeAt(0));
  return new File([bytes], `畫面截圖.${type.split('/')[1]}`, { type });
}

async function receiveHandoff(): Promise<void> {
  const id = location.hash.slice(1);
  if (!id) return;
  history.replaceState(null, '', location.pathname);
  const { handoff } = await chrome.runtime.sendMessage({ kind: 'take', id } satisfies Message).catch(() => ({ ok: false })) as Reply;
  if (main.inert) return;
  if (!handoff) {
    showStatus('剛才帶過來的內容已失效，請回到網頁再操作一次。');
    return;
  }
  if (handoff.kind === 'text') {
    const source = requiredElement<HTMLTextAreaElement>('#source-text');
    source.value = handoff.text;
    source.dispatchEvent(new Event('input'));
    return;
  }
  requiredElement<HTMLButtonElement>('#image-tab').click();
  const input = requiredElement<HTMLInputElement>('#image-file');
  const transfer = new DataTransfer();
  transfer.items.add(fileFromDataUrl(handoff.dataUrl));
  input.files = transfer.files;
  input.dispatchEvent(new Event('change'));
}

/** 同意之前不掛任何工具：貼上、拖放、偵測與交接都不會發生。 */
function start(): void {
  initTabs();
  initTextTool(announce);
  initImageTool(announce, { copyButton: requiredElement<HTMLButtonElement>('#copy-image') });
  initShortcuts({ text: requiredElement<HTMLElement>('#text-panel'), image: requiredElement<HTMLElement>('#image-panel') });
  main.inert = false;
  if (new URLSearchParams(location.search).get('capture') === 'retry') showStatus(CAPTURE_RETRY_MESSAGE);
  void receiveHandoff();
}

requiredElement<HTMLSpanElement>('#app-version').textContent = `v${__APP_VERSION__}`;
void requireConsent().then(start);
