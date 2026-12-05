export interface ClipboardItemLike {
  kind: string;
  type: string;
  getAsFile(): File | null;
}

export type PasteOutcome =
  | { kind: 'images'; files: File[] }
  | { kind: 'ignore' }
  | { kind: 'empty'; message: string };

export const NO_CLIPBOARD_IMAGE_MESSAGE = '剪貼簿裡沒有圖片；請先複製圖片或截圖，再按 Ctrl／Cmd＋V 貼上。';

const EXTENSION_BY_TYPE: Record<string, string> = { 'image/jpeg': 'jpg', 'image/svg+xml': 'svg' };

function extensionFor(type: string): string {
  return EXTENSION_BY_TYPE[type] ?? type.slice('image/'.length);
}

export function resolvePaste(items: ArrayLike<ClipboardItemLike>, editableTarget: boolean, firstNumber: number): PasteOutcome {
  const images = Array.from(items)
    .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
    .flatMap((item) => {
      const file = item.getAsFile();
      return file ? [file] : [];
    });
  if (images.length === 0) {
    return editableTarget ? { kind: 'ignore' } : { kind: 'empty', message: NO_CLIPBOARD_IMAGE_MESSAGE };
  }
  const files = images.map((file, index) => new File([file], `貼上圖片-${firstNumber + index}.${extensionFor(file.type)}`, { type: file.type }));
  return { kind: 'images', files };
}
