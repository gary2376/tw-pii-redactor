import { CONSENT_KEY, hasConsent, readConsentGrant, type ConsentGrant } from './consent.ts';
import { CAPTURE_RETRY_MESSAGE, type Handoff, type Reply, type ShowCard } from './messages.ts';

const MAX_TEXT_LENGTH = 1024 * 1024;
// Chrome 的訊息上限為 64 MiB，保留 JSON 與回覆欄位的空間。
const MAX_IMAGE_URL_LENGTH = 64 * 1024 * 1024 - 1024;
const INVALID_MESSAGE = '無效的擴充功能訊息。';
const CONSENT_REQUIRED = '請先同意使用說明，再操作一次。';
const CAPTURE_FAILED = '無法截取這個分頁，請回到要截圖的分頁重試。';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isChromeId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isHandoff(value: unknown): value is Handoff {
  if (!isRecord(value) || Object.keys(value).length !== 2) return false;
  if (value.kind === 'text') return typeof value.text === 'string' && value.text.length <= MAX_TEXT_LENGTH;
  if (value.kind !== 'image' || typeof value.dataUrl !== 'string' || value.dataUrl.length > MAX_IMAGE_URL_LENGTH) return false;
  const separator = value.dataUrl.indexOf(',');
  if (separator < 0 || !/^data:image\/[\w.+-]+;base64$/.test(value.dataUrl.slice(0, separator))) return false;
  const body = value.dataUrl.slice(separator + 1);
  const padding = body.endsWith('==') ? 2 : body.endsWith('=') ? 1 : 0;
  return body.length > 0 && body.length % 4 === 0 && !/[^A-Za-z0-9+/]/.test(body.slice(0, body.length - padding));
}

// ponytail: 交接內容只在記憶體；工作區分頁重新整理就沒有了，也不會寫進磁碟。
// 每筆交接綁定放入時的授權值，撤回後重新同意不能領到舊內容
const pending = new Map<string, { handoff: Handoff; grant: Promise<ConsentGrant | undefined> }>();
let consentRevision = 0;

async function stillConsented(revision: number): Promise<boolean> {
  return await hasConsent() && revision === consentRevision;
}

async function openWorkspace(handoff?: Handoff, query = '', grant = readConsentGrant()): Promise<void> {
  const id = handoff ? crypto.randomUUID() : '';
  if (handoff) pending.set(id, { handoff, grant });
  try {
    await chrome.tabs.create({ url: chrome.runtime.getURL(`workspace.html${query}${id && `#${id}`}`) });
  } catch (error) {
    pending.delete(id);
    throw error;
  }
}

/** 還沒同意就不讀頁面、不截圖：只開工作區顯示同意畫面，同意後由使用者重新操作。 */
async function consentFirst(): Promise<ConsentGrant | undefined> {
  const grant = await readConsentGrant();
  if (grant === undefined) await openWorkspace();
  return grant;
}

class ActiveTabChanged extends Error {
  constructor() { super(CAPTURE_RETRY_MESSAGE); }
}

async function confirmActiveTab(tabId: number, windowId: number): Promise<chrome.tabs.Tab> {
  const [active] = await chrome.tabs.query({ active: true, windowId }).catch(() => []);
  if (active?.id !== tabId || active.status === 'loading') throw new ActiveTabChanged();
  return active;
}

async function captureDocumentId(tabId: number): Promise<string> {
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId }, injectImmediately: true, func: () => undefined,
  }).catch(() => []);
  if (!frame?.documentId) throw new ActiveTabChanged();
  return frame.documentId;
}

async function captureTab(tabId: number, windowId: number): Promise<void> {
  const revision = consentRevision;
  let changed = false;
  const onActivated = (active: chrome.tabs.OnActivatedInfo): void => {
    if (active.windowId === windowId && active.tabId !== tabId) changed = true;
  };
  const onUpdated = (id: number, update: chrome.tabs.OnUpdatedInfo): void => {
    if (id === tabId && (update.status === 'loading' || update.url !== undefined)) changed = true;
  };
  chrome.tabs.onActivated.addListener(onActivated);
  chrome.tabs.onUpdated.addListener(onUpdated);
  try {
    const grant = await consentFirst();
    if (grant === undefined || revision !== consentRevision) return;
    const before = await confirmActiveTab(tabId, windowId);
    const documentId = await captureDocumentId(tabId);
    if (changed) throw new ActiveTabChanged();
    // 比對授權值本身：撤回後重新同意時，storage.onChanged 可能還沒送到
    const sameGrant = async (): Promise<boolean> => await readConsentGrant() === grant && revision === consentRevision;
    if (!await sameGrant()) throw new Error(CONSENT_REQUIRED);
    let dataUrl: string;
    try {
      dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
    } finally {
      const afterDocumentId = await captureDocumentId(tabId);
      const after = await confirmActiveTab(tabId, windowId);
      if (changed || before.url !== after.url || documentId !== afterDocumentId) throw new ActiveTabChanged();
    }
    if (!await sameGrant()) throw new Error(CONSENT_REQUIRED);
    if (changed) throw new ActiveTabChanged();
    if (dataUrl.length > MAX_IMAGE_URL_LENGTH) throw new Error('截圖太大，無法帶入工作區。');
    await openWorkspace({ kind: 'image', dataUrl }, '', Promise.resolve(grant));
  } finally {
    chrome.tabs.onActivated.removeListener(onActivated);
    chrome.tabs.onUpdated.removeListener(onUpdated);
  }
}

async function captureFromTab(tabId: number, windowId: number): Promise<void> {
  try {
    await captureTab(tabId, windowId);
  } catch (error) {
    if (!(error instanceof ActiveTabChanged)) throw error;
    await openWorkspace(undefined, '?capture=retry');
  }
}

/** 把小卡片注入使用者剛剛操作的分頁；只靠 activeTab，沒有任何網站的常駐權限。 */
async function showCard(tabId: number, frameId: number, options: {
  readSelection?: () => string;
  expectedGrant?: ConsentGrant;
} = {}): Promise<void> {
  const revision = consentRevision;
  const grant = options.expectedGrant === undefined ? await consentFirst() : await readConsentGrant();
  if (grant === undefined || revision !== consentRevision ||
      (options.expectedGrant !== undefined && grant !== options.expectedGrant)) return;
  const sameGrant = async (): Promise<boolean> => await readConsentGrant() === grant && revision === consentRevision;
  const selection = options.readSelection?.() ?? '';
  const fallbackText = selection.length <= MAX_TEXT_LENGTH ? selection : '';
  const target = { tabId, frameIds: [frameId] };
  try {
    const [injected] = await chrome.scripting.executeScript({ target, files: ['card.js'] });
    if (!await sameGrant()) return;
    if (!injected?.documentId) throw new Error('找不到小卡片的文件。');
    await chrome.tabs.sendMessage(tabId, { kind: 'show-card', fallbackText, grant } satisfies ShowCard, { documentId: injected.documentId });
  } catch {
    // chrome://、線上應用程式商店等頁面不能注入：有選取文字就改到工作區處理
    if (await sameGrant()) await openWorkspace(fallbackText ? { kind: 'text', text: fallbackText } : undefined, '', Promise.resolve(grant));
  }
}

/** 快捷鍵沒有指定框架：找出焦點所在的框架（activeTab 讀不到跨來源框架，那種情況退回最上層）。 */
async function focusedFrame(tabId: number): Promise<number> {
  try {
    const found = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => document.hasFocus() && !(document.activeElement instanceof HTMLIFrameElement),
    });
    return found.find((frame) => frame.result === true)?.frameId ?? 0;
  } catch {
    return 0;
  }
}

function report(task: Promise<unknown>): void {
  task.catch((error: unknown) => console.warn('你看不到：操作失敗', error));
}

const enabledMenus: chrome.contextMenus.CreateProperties[] = [
  { id: 'mask-selection', title: '遮蔽選取文字的個資', contexts: ['selection'] },
  { id: 'mask-field', title: '遮蔽這個輸入框的個資', contexts: ['editable'] },
  { id: 'capture-tab', title: '截取目前畫面打碼', contexts: ['page', 'image'] },
];
const enableMenu: chrome.contextMenus.CreateProperties =
  { id: 'enable', title: '啟用「你看不到」個資打碼', contexts: ['page'] };

// Chrome 116 的選單 API 仍用 callback。等待每次移除與建立，避免啟動事件及同意變更互相覆寫。
function menuOperation(run: (done: () => void) => void): Promise<void> {
  return new Promise((resolve, reject) => run(() => {
    const error = chrome.runtime.lastError;
    if (error) reject(new Error(error.message));
    else resolve();
  }));
}

let appliedConsent: boolean | undefined;
let menuUpdate = Promise.resolve();
function syncMenus(): void {
  menuUpdate = menuUpdate.then(async () => {
    const agreed = await hasConsent();
    if (agreed === appliedConsent) return;
    appliedConsent = undefined;
    await menuOperation((done) => chrome.contextMenus.removeAll(done));
    for (const menu of agreed ? enabledMenus : [enableMenu]) {
      await menuOperation((done) => chrome.contextMenus.create(menu, done));
    }
    appliedConsent = agreed;
  }).catch((error: unknown) => {
    console.warn('你看不到：無法更新右鍵選單', error);
  });
}

chrome.runtime.onInstalled.addListener(syncMenus);
chrome.runtime.onStartup.addListener(syncMenus);
chrome.storage.onChanged.addListener((changes, area) => {
  const consent = changes[CONSENT_KEY];
  if (area !== 'local' || !consent) return;
  if (consent.newValue !== consent.oldValue) {
    consentRevision += 1;
    pending.clear();
  }
  syncMenus();
});
syncMenus();

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'enable') report(openWorkspace());
  else if (tab?.id !== undefined) {
    if (info.menuItemId === 'capture-tab') report(captureFromTab(tab.id, tab.windowId));
    if (info.menuItemId === 'mask-selection' || info.menuItemId === 'mask-field') {
      report(showCard(tab.id, info.frameId ?? 0, { readSelection: () => info.selectionText ?? '' }));
    }
  }
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (tab?.id === undefined) return;
  if (command === 'capture-tab') report(captureFromTab(tab.id, tab.windowId));
  if (command === 'mask-selection') {
    const tabId = tab.id;
    // 找焦點框架也要注入頁面，所以同意檢查要在它之前
    const revision = consentRevision;
    report((async () => {
      const expectedGrant = await consentFirst();
      if (expectedGrant === undefined || revision !== consentRevision) return;
      const frameId = await focusedFrame(tabId);
      if (revision === consentRevision) await showCard(tabId, frameId, { expectedGrant });
    })());
  }
});

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse: (reply: Reply) => void) => {
  if (sender.id !== chrome.runtime.id) return false;
  const ownPage = sender.url?.startsWith(chrome.runtime.getURL('')) === true;
  const reject = (): false => { sendResponse({ ok: false, error: INVALID_MESSAGE }); return false; };
  if (!isRecord(message)) return reject();
  if (message.kind === 'take') {
    const { id } = message;
    if (!ownPage || typeof id !== 'string' || id.length !== 36) return reject();
    const entry = pending.get(id);
    pending.delete(id);
    void Promise.all([readConsentGrant(), entry?.grant]).then(([current, queued]) => {
      const handoff = current !== undefined && current === queued ? entry?.handoff : undefined;
      sendResponse({ ok: handoff !== undefined, ...(handoff && { handoff }) });
    });
    return true;
  }
  if (message.kind === 'capture') {
    const { tabId, windowId } = message;
    if (!ownPage || !isChromeId(tabId) || !isChromeId(windowId)) return reject();
    void captureTab(tabId, windowId).then(
      () => sendResponse({ ok: true }),
      (error: unknown) => sendResponse({ ok: false, error: error instanceof ActiveTabChanged ? error.message : CAPTURE_FAILED }),
    );
    return true;
  }
  if (message.kind === 'open') {
    const { handoff } = message;
    // 內容腳本只能在已同意時交接文字。擴充頁面可開空白工作區顯示同意畫面。
    if (!ownPage && (!isRecord(handoff) || handoff.kind !== 'text')) return reject();
    if (handoff !== undefined && !isHandoff(handoff)) return reject();
    const revision = consentRevision;
    void (async () => {
      if (handoff && !await stillConsented(revision)) {
        sendResponse({ ok: false, error: CONSENT_REQUIRED });
        return;
      }
      await openWorkspace(handoff);
      sendResponse({ ok: true });
    })().catch(() => sendResponse({ ok: false, error: '無法開啟工作區，請再按一次。' }));
    return true;
  }
  return reject();
});
