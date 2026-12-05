import { requiredContext } from './dom.ts';
import { canExportOriginal, exportSize } from './image-budget.ts';
import { decodeOriginalImage } from './image-decode.ts';
import { scaleBox, type Box, type Size } from './mask.ts';

export interface MaskedExport {
  file: Blob;
  boxes: readonly Box[];
  sourceSize: Size;
  mimeType: string;
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('瀏覽器無法建立輸出圖片')), type, quality);
  });
}

/** Re-decodes the original, paints opaque black boxes and re-encodes it as a new bitmap, so no metadata survives. */
export async function renderMaskedBlob({ file, boxes, sourceSize, mimeType }: MaskedExport): Promise<Blob> {
  let bitmap: ImageBitmap | null = null;
  const output = document.createElement('canvas');
  try {
    bitmap = await decodeOriginalImage(file, canExportOriginal(sourceSize) ? undefined : exportSize(sourceSize));
    output.width = bitmap.width;
    output.height = bitmap.height;
    const context = requiredContext(output, { willReadFrequently: true });
    context.drawImage(bitmap, 0, 0);
    const outputSize = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    bitmap = null;
    context.fillStyle = '#000000';
    const downscaled = outputSize.width < sourceSize.width || outputSize.height < sourceSize.height;
    for (const sourceBox of boxes) {
      const box = scaleBox(sourceBox, sourceSize, outputSize);
      // Resampling can pull pixels from inside a source box past its scaled edge.
      const margin = downscaled ? 2 : 0;
      const x = Math.max(0, box.x - margin);
      const y = Math.max(0, box.y - margin);
      const right = Math.min(outputSize.width, box.x + box.width + margin);
      const bottom = Math.min(outputSize.height, box.y + box.height + margin);
      context.fillRect(x, y, right - x, bottom - y);
    }
    return await canvasToBlob(output, mimeType, mimeType === 'image/jpeg' ? 0.92 : undefined);
  } finally {
    bitmap?.close();
    output.width = 1;
    output.height = 1;
  }
}

export function startDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    anchor.click();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }
}
