import { estimateTextAngle } from './tilt.ts';
import type { RescueIo } from './rescue.ts';
import type { OcrBox, OcrLine } from './types.ts';

export interface Context2D {
  fillStyle: string | CanvasGradient | CanvasPattern;
  fillRect(x: number, y: number, width: number, height: number): void;
  translate(x: number, y: number): void;
  rotate(angle: number): void;
  drawImage(image: object, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number): void;
  getImageData(x: number, y: number, width: number, height: number): { data: ArrayLike<number> };
}

export interface Scratch<Canvas extends { width: number; height: number }> {
  canvas: Canvas;
  context: Context2D;
}

export interface RescueEnvironment<Canvas extends { width: number; height: number }> {
  /** The image the first pass read. */
  source: Canvas;
  createScratch(width: number, height: number): Scratch<Canvas>;
  detect(): Promise<OcrBox[]>;
  recognize(canvas: Canvas): Promise<OcrLine[]>;
  keepAlive(): void;
}

/** Side, in pixels, that a region is shrunk to before its direction is measured. */
export const ANGLE_PATCH_SIDE = 192;

const gray = (red: number, green: number, blue: number): number => (red * 77 + green * 150 + blue * 29) >> 8;

/** The rescue's view of the canvas: measuring a region, drawing it turned, and releasing every scratch canvas it made. */
export function createRescueIo<Canvas extends { width: number; height: number }>(env: RescueEnvironment<Canvas>): RescueIo {
  return {
    detect: () => env.detect(),
    keepAlive: () => env.keepAlive(),
    textAngle(region) {
      const scale = Math.min(1, ANGLE_PATCH_SIDE / Math.max(region.width, region.height));
      const width = Math.max(3, Math.round(region.width * scale));
      const height = Math.max(3, Math.round(region.height * scale));
      const { canvas, context } = env.createScratch(width, height);
      try {
        context.drawImage(env.source, region.x, region.y, region.width, region.height, 0, 0, width, height);
        const rgba = context.getImageData(0, 0, width, height).data;
        const data = new Uint8ClampedArray(width * height);
        for (let index = 0; index < data.length; index += 1) {
          data[index] = gray(rgba[4 * index] ?? 0, rgba[4 * index + 1] ?? 0, rgba[4 * index + 2] ?? 0);
        }
        return estimateTextAngle({ width, height, data });
      } finally {
        canvas.width = 1;
      }
    },
    async readRotated(frame) {
      const { region } = frame;
      let tint: Scratch<Canvas> | null = null;
      let turned: Scratch<Canvas> | null = null;
      try {
        tint = env.createScratch(1, 1);
        turned = env.createScratch(frame.size.width, frame.size.height);
        tint.context.drawImage(env.source, region.x, region.y, region.width, region.height, 0, 0, 1, 1);
        const pixel = tint.context.getImageData(0, 0, 1, 1).data;
        const target = turned.context;
        target.fillStyle = `rgb(${pixel[0] ?? 0} ${pixel[1] ?? 0} ${pixel[2] ?? 0})`;
        target.fillRect(0, 0, frame.size.width, frame.size.height);
        target.translate(frame.size.width / 2, frame.size.height / 2);
        target.rotate(frame.degrees * Math.PI / 180);
        target.drawImage(env.source, region.x, region.y, region.width, region.height, -region.width / 2, -region.height / 2, region.width, region.height);
        return await env.recognize(turned.canvas);
      } finally {
        if (turned) turned.canvas.width = 1;
        if (tint) tint.canvas.width = 1;
      }
    },
  };
}
