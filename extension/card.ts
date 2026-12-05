import { onConsentRevoked, readConsentGrant } from './consent.ts';
import type { Message, Reply, ShowCard } from './messages.ts';
import { QUICK_LIMIT, quickMask, twoStep } from './quick-mask.ts';

type Field = HTMLTextAreaElement | HTMLInputElement;

/** 使用者要遮的內容，以及能不能原地換掉。 */
interface Source {
  text: string;
  replace?: (masked: string) => boolean;
}

declare global {
  interface Window { niKanBuDaoCard?: boolean }
}

const isTextField = (element: Element | null): element is Field =>
  element instanceof HTMLTextAreaElement || (element instanceof HTMLInputElement && /^(text|search|)$/.test(element.getAttribute('type') ?? ''));

function activeElement(): Element | null {
  let element = document.activeElement;
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
  return element;
}

function fieldSource(field: Field): Source {
  const whole = field.selectionStart === field.selectionEnd;
  const start = whole ? 0 : field.selectionStart ?? 0;
  const end = whole ? field.value.length : field.selectionEnd ?? field.value.length;
  const before = field.value;
  return {
    text: before.slice(start, end),
    ...(!field.readOnly && !field.disabled && {
      replace: (masked: string) => {
        if (!field.isConnected || field.value !== before) return false;
        field.focus();
        field.setSelectionRange(start, end);
        // 網頁可能在 focus 事件裡把焦點或內容換掉；不是原本那一欄就不寫
        if (activeElement() !== field || field.value !== before) return false;
        // execCommand 保留網頁自己的復原堆疊，框架也收得到 input 事件
        document.execCommand('insertText', false, masked);
        return field.value === before.slice(0, start) + masked + before.slice(end);
      },
    }),
  };
}

/** 比對用：忽略編輯器自行調整的換行與空白。 */
const squash = (text: string): string => text.replace(/\s+/g, '');

function editableSource(host: HTMLElement): Source {
  const selection = window.getSelection();
  const inside = (): boolean => !!selection && host.contains(selection.anchorNode) && host.contains(selection.focusNode);
  if (selection && (selection.isCollapsed || !inside())) selection.selectAllChildren(host);
  const range = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
  const startNode = range?.startContainer;
  const startOffset = range?.startOffset;
  const endNode = range?.endContainer;
  const endOffset = range?.endOffset;
  const text = selection?.toString() ?? '';
  // Range.toString() 不含 <br>／段落換行，不能和畫面上的選取文字直接比
  const rangeText = range?.toString();
  const before = host.textContent;
  const sameRange = (): boolean => host.isConnected && host.textContent === before && !!range && range.toString() === rangeText &&
    range.startContainer === startNode && range.startOffset === startOffset &&
    range.endContainer === endNode && range.endOffset === endOffset;
  return {
    text,
    ...(range && {
      replace: (masked: string) => {
        if (!sameRange()) return false;
        host.focus();
        if (!sameRange()) return false;
        const current = window.getSelection();
        current?.removeAllRanges();
        current?.addRange(range);
        if (activeElement() !== host || current?.toString() !== text || !sameRange()) return false;
        const head = document.createRange();
        head.selectNodeContents(host);
        head.setEnd(range.startContainer, range.startOffset);
        const tail = document.createRange();
        tail.selectNodeContents(host);
        tail.setStart(range.endContainer, range.endOffset);
        const expected = squash(head.toString() + masked + tail.toString());
        if (!document.execCommand('insertText', false, masked)) return false;
        // 整個輸入框必須剛好是「前段＋遮蔽結果＋後段」，否則一律回報沒有成功
        return squash(host.textContent ?? '') === expected;
      },
    }),
  };
}

function focusedSource(fallbackText: string): Source {
  const element = activeElement();
  if (isTextField(element)) {
    // 右鍵帶來選取文字、欄位卻沒有選取範圍：選的是欄位以外的內容
    return fallbackText && element.selectionStart === element.selectionEnd ? { text: fallbackText } : fieldSource(element);
  }
  if (element instanceof HTMLElement && element.isContentEditable) {
    return editableSource(element.closest<HTMLElement>('[contenteditable]:not([contenteditable="false"])') ?? element);
  }
  return { text: window.getSelection()?.toString() || fallbackText };
}

/** 右鍵指令帶來的選取文字，和焦點欄位的內容不是同一份時，以使用者選的那份為準（不提供取代）。 */
function readSource(fallbackText: string): Source {
  const source = focusedSource(fallbackText);
  return fallbackText && squash(source.text) !== squash(fallbackText) ? { text: fallbackText } : source;
}

const STYLE = `
:host{all:initial}
.card{position:fixed;right:16px;bottom:16px;z-index:2147483647;width:min(360px,calc(100vw - 32px));box-sizing:border-box;padding:14px;border-radius:12px;border:1px solid #bdc9c5;background:#fff;color:#17201e;box-shadow:0 12px 32px rgba(0,0,0,.25);font:14px/1.5 "PingFang TC","Noto Sans TC",system-ui,sans-serif;text-align:left}
header{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px}
strong{font-size:15px}
p{margin:4px 0}
.note{color:#53615e;font-size:12px}
pre{margin:8px 0;padding:8px;max-height:180px;overflow:auto;border-radius:8px;background:#eef2f0;white-space:pre-wrap;word-break:break-word;font:13px/1.5 inherit}
.actions{display:flex;flex-wrap:wrap;gap:8px}
button{font:inherit;padding:6px 12px;border-radius:8px;border:1px solid #bdc9c5;background:#fff;color:#17201e;cursor:pointer}
button.primary{background:#0f6b63;border-color:#0f6b63;color:#fff}
button[data-armed]{background:#835b00;border-color:#835b00;color:#fff}
button:focus-visible{outline:3px solid #007f73;outline-offset:2px}
@media (prefers-color-scheme:dark){.card,button{background:#18201e;color:#edf3f1;border-color:#3a4a46}pre{background:#222c29}.note{color:#b5c2be}}
`;

let close: (() => void) | undefined;

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

function showCard(source: Source): void {
  close?.();
  const host = document.createElement('div');
  // closed：網頁的腳本拿不到卡片內容，也按不到按鈕
  const root = host.attachShadow({ mode: 'closed' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(STYLE);
  root.adoptedStyleSheets = [sheet];
  const card = element('section', '', 'card');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', '你看不到：個資遮蔽');
  const header = element('header');
  const closeButton = element('button', '關閉');
  header.append(element('strong', '你看不到'), closeButton);
  const status = element('p');
  status.setAttribute('role', 'status');
  const actions = element('div', '', 'actions');
  const openButton = element('button', '到工作區細修');
  openButton.addEventListener('click', async (event) => {
    if (!event.isTrusted) return;
    openButton.disabled = true;
    try {
      const reply: Reply | undefined = await chrome.runtime.sendMessage({ kind: 'open', handoff: { kind: 'text', text: source.text } } satisfies Message);
      if (reply?.ok === true) {
        if (host.isConnected) close?.();
        return;
      }
    } catch {
      // 傳送失敗時留在卡片上，讓使用者重試。
    }
    openButton.disabled = false;
    status.textContent = '無法開啟工作區，請再按一次。';
  });
  card.append(header, status);

  if (!source.text.trim()) {
    status.textContent = '沒有選取到文字。請先選取文字，或點進輸入框再按一次。';
  } else if (source.text.length > QUICK_LIMIT) {
    status.textContent = `超過 ${QUICK_LIMIT.toLocaleString('zh-TW')} 字，請到工作區處理。`;
    actions.append(openButton);
  } else {
    const result = quickMask(source.text);
    status.textContent = result.count === 0 ? '未偵測到已支援的個資，仍請自己看一次。' : `遮蔽 ${result.count} 項：${result.summary.join('、')}`;
    const preview = element('pre', result.masked);
    preview.tabIndex = 0;
    const note = element('p', '自動偵測可能漏掉姓名、地址等，按之前請看過上面的結果。', 'note');
    const copy = element('button', '複製', 'primary');
    twoStep(copy, '我看過了，確定複製', () => {
      // 非安全來源（一般 http 網頁）沒有 navigator.clipboard
      void (navigator.clipboard?.writeText(result.masked) ?? Promise.reject(new Error('no clipboard'))).then(
        () => { status.textContent = '已複製遮蔽後文字。'; },
        () => {
          window.getSelection()?.selectAllChildren(preview);
          status.textContent = '無法自動複製；請到工作區複製。';
        },
      );
    });
    actions.append(copy);
    const { replace } = source;
    if (replace && result.count > 0) {
      const swap = element('button', '取代原文');
      twoStep(swap, '我看過了，確定取代', () => {
        const done = replace(result.masked);
        status.textContent = done
          ? '已取代。送出前請再看一次輸入框；要還原按 Ctrl／Cmd＋Z。'
          : '沒有成功取代，請檢查輸入框，改用「複製」後自己貼上。';
        if (done) swap.remove();
      });
      actions.append(swap);
    }
    actions.append(openButton);
    card.append(preview, note);
  }
  card.append(actions);
  root.append(card);
  // 按卡片上的按鈕時，不要把網頁輸入框的焦點與選取搶走
  card.addEventListener('mousedown', (event) => {
    if (event.target instanceof HTMLButtonElement) event.preventDefault();
  });
  const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape') close?.(); };
  document.addEventListener('keydown', onKey, true);
  close = () => {
    document.removeEventListener('keydown', onKey, true);
    host.remove();
    close = undefined;
  };
  closeButton.addEventListener('click', () => close?.());
  document.documentElement.append(host);
}

// 同一頁可能注入很多次，監聽器只掛一次
// 用 !== true：網頁上同名 id 的元素不能讓這裡誤以為掛過了
if (window.niKanBuDaoCard !== true) {
  window.niKanBuDaoCard = true;
  let revision = 0;
  onConsentRevoked(() => {
    revision += 1;
    close?.();
  });
  chrome.runtime.onMessage.addListener((message: ShowCard, sender) => {
    if (sender.id !== chrome.runtime.id || message.kind !== 'show-card') return;
    const requestedRevision = revision;
    void readConsentGrant().then((grant) => {
      if (grant === undefined || grant !== message.grant || revision !== requestedRevision) return;
      showCard(readSource(message.fallbackText));
    });
  });
}
