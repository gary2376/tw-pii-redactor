import { resolvePaste } from './clipboard-image.ts';
import { isExportConfirmPending } from './export-confirm.ts';

export interface IntakeElements {
  input: HTMLInputElement;
  dropZone: HTMLElement;
  imagePanel: HTMLElement;
}

/** Turns file picks, drops and pastes into one stream of files. */
export function attachIntake(
  { input, dropZone, imagePanel }: IntakeElements,
  onFiles: (files: File[]) => void,
  onEmptyPaste: (message: string) => void,
): void {
  let pasteCount = 1;
  input.addEventListener('change', () => {
    if (!isExportConfirmPending()) onFiles([...input.files ?? []]);
    input.value = '';
  });
  ['dragenter', 'dragover'].forEach((name) => dropZone.addEventListener(name, (event) => {
    event.preventDefault();
    dropZone.dataset.dragging = String(!isExportConfirmPending());
  }));
  ['dragleave', 'drop'].forEach((name) => dropZone.addEventListener(name, (event) => {
    event.preventDefault();
    dropZone.dataset.dragging = 'false';
  }));
  dropZone.addEventListener('drop', (event) => {
    if (!isExportConfirmPending()) onFiles([...event.dataTransfer?.files ?? []]);
  });

  document.addEventListener('paste', (event) => {
    if (imagePanel.hidden) return;
    if (isExportConfirmPending()) {
      event.preventDefault();
      return;
    }
    const target = event.target;
    const editable = target instanceof HTMLElement && target.matches('textarea, select, input:not([type="file"], [type="checkbox"], [type="radio"]), [contenteditable]');
    const outcome = resolvePaste(event.clipboardData?.items ?? [], editable, pasteCount);
    if (outcome.kind === 'ignore') return;
    event.preventDefault();
    if (outcome.kind === 'empty') {
      onEmptyPaste(outcome.message);
      return;
    }
    pasteCount += outcome.files.length;
    onFiles(outcome.files);
  });
}
