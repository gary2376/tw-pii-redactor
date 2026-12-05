const TYPING = 'input, textarea, select, [contenteditable="true"]';

/**
 * Keyboard shortcuts for the visible tab. Each one clicks the matching button, so a disabled
 * button blocks it and the button's own handler stays the only place the action lives.
 * Inside a text field only Ctrl/Cmd+Enter (copy) is taken; undo there stays the browser's own.
 */
export function initShortcuts(panels: { text: HTMLElement; image: HTMLElement }): void {
  const click = (selector: string, event: KeyboardEvent): void => {
    const button = document.querySelector<HTMLButtonElement>(selector);
    if (!button || button.disabled) return;
    event.preventDefault();
    button.click();
  };
  document.addEventListener('keydown', (event) => {
    // Held keys auto-repeat; a repeated Delete would walk through and remove every following box.
    if (event.defaultPrevented || event.isComposing || event.repeat) return;
    // 匯出確認對話框開著時，背景的框與遮蔽設定不能被快捷鍵改動
    if (document.querySelector('dialog[open]')) return;
    const textActive = !panels.text.hidden;
    const typing = event.target instanceof Element && event.target.matches(TYPING);
    const mod = event.ctrlKey || event.metaKey;
    if (mod && event.key === 'Enter' && textActive) return click('#copy-masked', event);
    if (typing || (!mod && event.key !== 'Delete')) return;
    const suffix = textActive ? 'text' : 'image';
    const key = event.key.toLowerCase();
    if (mod && key === 'z') click(event.shiftKey ? `#redo-${suffix}` : `#undo-${suffix}`, event);
    else if (mod && key === 'y') click(`#redo-${suffix}`, event);
    else if (event.key === 'Delete' && !textActive) click('#delete-box', event);
  });
}
