export interface ClosableImage {
  width: number;
  height: number;
  close(): void;
}

export class LoadGeneration {
  private value = 0;

  begin(): number {
    this.value += 1;
    return this.value;
  }

  isCurrent(generation: number): boolean {
    return generation === this.value;
  }
}

export async function runLatestImageLoad<T extends ClosableImage>(
  generations: LoadGeneration,
  generation: number,
  decode: () => Promise<T>,
  commit: (image: T) => void | Promise<void>,
  fail: (error: unknown) => void,
): Promise<void> {
  let image: T | undefined;
  try {
    image = await decode();
    if (!generations.isCurrent(generation)) return;
    await commit(image);
  } catch (error) {
    if (generations.isCurrent(generation)) fail(error);
  } finally {
    image?.close();
  }
}
