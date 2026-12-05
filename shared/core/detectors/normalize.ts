import type { NormalizedText } from './types.ts';

const OCR_SIMPLIFIED_TO_TRADITIONAL: Readonly<Record<string, string>> = {
  区: '區',
  号: '號',
  楼: '樓',
  县: '縣',
  镇: '鎮',
  乡: '鄉',
};

/** Address-only OCR repair. Every replacement is one UTF-16 code unit. */
export function normalizeOcrChinese(text: string): string {
  return text.replace(/[区号楼县镇乡]/g, (char) => OCR_SIMPLIFIED_TO_TRADITIONAL[char] ?? char);
}

function normalizeCodeUnit(char: string): string {
  const code = char.charCodeAt(0);
  if (code >= 0xff01 && code <= 0xff5e) {
    return String.fromCharCode(code - 0xfee0);
  }
  if (char === '\u3000') return ' ';
  if (/[－–—﹣]/.test(char)) return '-';
  return char;
}

/**
 * Normalizes full-width ASCII and dash variants without losing raw offsets.
 * The map stores string boundaries rather than only character positions so an
 * end offset can be restored without guessing.
 */
export function normalizeForDetection(raw: string): NormalizedText {
  let text = '';
  const rawOffsets: number[] = [];

  for (let rawIndex = 0; rawIndex < raw.length; rawIndex += 1) {
    const normalized = normalizeCodeUnit(raw[rawIndex] ?? '');
    for (let index = 0; index < normalized.length; index += 1) {
      rawOffsets.push(rawIndex);
      text += normalized[index];
    }
  }
  rawOffsets.push(raw.length);

  return { raw, text, rawOffsets };
}
