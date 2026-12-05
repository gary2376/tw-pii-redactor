import { workingSize } from './image-budget.ts';
import type { ClosableImage } from './image-state.ts';
import type { Size } from './mask.ts';

/** Reads the EXIF-oriented pixel size from the header without keeping a decoded copy. */
export async function readImageSize(file: Blob): Promise<Size> {
  const url = URL.createObjectURL(file);
  const image = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('無法讀取圖片尺寸'));
      image.src = url;
    });
    return { width: image.naturalWidth, height: image.naturalHeight };
  } finally {
    image.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

export interface WorkingImage extends ClosableImage {
  bitmap: ImageBitmap;
  original: Size;
}

/** Decodes straight to the capped working size so a large photo is never fully expanded for editing. */
export async function decodeWorkingImage(file: Blob): Promise<WorkingImage> {
  const original = await readImageSize(file);
  const working = workingSize(original);
  const scaled = working.width !== original.width || working.height !== original.height;
  const bitmap = await createImageBitmap(file, {
    imageOrientation: 'from-image',
    ...(scaled ? { resizeWidth: working.width, resizeHeight: working.height, resizeQuality: 'high' as const } : {}),
  });
  return { bitmap, original, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
}

export function decodeOriginalImage(file: Blob, target?: Size): Promise<ImageBitmap> {
  return createImageBitmap(file, {
    imageOrientation: 'from-image',
    ...(target ? { resizeWidth: target.width, resizeHeight: target.height, resizeQuality: 'high' as const } : {}),
  });
}
