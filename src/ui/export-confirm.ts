import { requiredElement } from './dom.ts';

let pending = false;

export const isExportConfirmPending = (): boolean => pending;

/** 複製或下載前要求使用者按「我已檢查」；取消、Esc 或已有對話框開著都回傳 false。 */
export function confirmExport(warning = ''): Promise<boolean> {
  if (pending) return Promise.resolve(false);
  const dialog = requiredElement<HTMLDialogElement>('#export-confirm');
  const confirmButton = requiredElement<HTMLButtonElement>('#export-confirm-yes');
  const cancelButton = requiredElement<HTMLButtonElement>('#export-confirm-no');
  const warningText = requiredElement<HTMLParagraphElement>('#export-confirm-warning');
  warningText.textContent = warning;
  warningText.hidden = warning === '';
  pending = true;
  return new Promise((resolve) => {
    let confirmed = false;
    const onYes = (): void => { confirmed = true; dialog.close(); };
    const onNo = (): void => dialog.close();
    const cleanup = (): void => {
      confirmButton.removeEventListener('click', onYes);
      cancelButton.removeEventListener('click', onNo);
      pending = false;
    };
    const onClose = (): void => { cleanup(); resolve(confirmed); };
    dialog.addEventListener('close', onClose, { once: true });
    confirmButton.addEventListener('click', onYes);
    cancelButton.addEventListener('click', onNo);
    try {
      dialog.showModal();
    } catch {
      // 開不了確認視窗就不放行匯出，也不能讓 pending 卡死
      dialog.removeEventListener('close', onClose);
      cleanup();
      resolve(false);
      return;
    }
    cancelButton.focus();
  });
}
