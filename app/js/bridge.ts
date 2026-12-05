// App（JavaScriptCore）與共用偵測規則的唯一接口。進出都是 JSON 字串。
import { detect } from '../../shared/core/detectors/index.ts';
import { normalizeOcrChinese } from '../../shared/core/detectors/normalize.ts';
import { expandFaceBox } from '../../shared/core/face/expand.ts';
import { clampBox } from '../../shared/core/ocr/geometry.ts';
import { suggestionsFromOcr } from '../../shared/core/ocr/suggestions.ts';
import type { OcrBox, OcrLine, OcrResult } from '../../shared/core/ocr/types.ts';
import { documentAdvice, documentModeNote, documentModeSuggestion } from '../../shared/ui/document-mode.ts';
import { MANUAL_CATEGORIES, scanManualRules, type ManualCategory } from '../../shared/ui/manual-rules.ts';
import { maskTextBySpans, type MaskSpan, type TextMaskStyle } from '../../shared/ui/mask.ts';
import { isLowConfidence, piiTypeLabel } from '../../shared/ui/pii-labels.ts';

interface NativeLine { text: string; box: OcrBox; confidence: number; chars: { c: string; box: OcrBox }[] }
interface ImageInput { width: number; height: number; lines: NativeLine[]; faces: OcrBox[]; barcodes: OcrBox[]; coverAll: boolean; userChose: boolean }

/** 四周外擴字高的一部分：寧可多遮（ADR 0006）。 */
const pad = (box: OcrBox, size: { width: number; height: number }, amount: number): OcrBox =>
  clampBox({ x: box.x - amount, y: box.y - amount, width: box.width + amount * 2, height: box.height + amount * 2 }, size);

function toLine(line: NativeLine): OcrLine {
  let offset = 0;
  const chars = line.chars.map(({ c, box }) => {
    const char = normalizeOcrChinese(c);
    const start = offset;
    offset += char.length;
    return { char, start, end: offset, box };
  });
  return { text: chars.map((item) => item.char).join(''), box: line.box, confidence: line.confidence, chars };
}

/** Vision 把同一列的標籤與值拆成兩段時，依列（垂直中心相近）再由左到右排，值才不會跑到標籤前面。 */
function readingOrder(lines: NativeLine[]): NativeLine[] {
  const center = (line: NativeLine) => line.box.y + line.box.height / 2;
  const rows: NativeLine[][] = [];
  for (const line of [...lines].sort((a, b) => center(a) - center(b))) {
    const first = rows[rows.length - 1]?.[0];
    if (first && center(line) - center(first) < Math.min(first.box.height, line.box.height) / 2) rows[rows.length - 1]!.push(line);
    else rows.push([line]);
  }
  return rows.flatMap((row) => row.sort((a, b) => a.box.x - b.box.x));
}

function analyzeImage(input: ImageInput) {
  const size = { width: input.width, height: input.height };
  const result: OcrResult = { ...size, lines: readingOrder(input.lines).map(toLine) };
  const advice = documentAdvice(result, { on: input.coverAll, userChose: input.userChose });
  const coverAll = input.coverAll || advice?.action === 'switch';
  const lineHeights = result.lines.map((line) => line.box.height).sort((a, b) => a - b);
  const margin = Math.max(2, Math.round((lineHeights[lineHeights.length >> 1] ?? 20) * 0.12));
  const text = suggestionsFromOcr(result, coverAll).map((item) => ({
    ...pad(item.box, size, margin), type: item.type, label: piiTypeLabel(item.type), low: isLowConfidence(item.confidence),
  }));
  const faces = input.faces.map((face) => ({ ...expandFaceBox(face, size), type: 'face', label: piiTypeLabel('face'), low: false }));
  const barcodes = coverAll
    ? input.barcodes.map((box) => ({ ...pad(box, size, margin), type: 'barcode', label: piiTypeLabel('barcode'), low: false }))
    : [];
  return {
    boxes: [...text, ...faces, ...barcodes],
    coverAll,
    note: advice ? (advice.action === 'switch' ? documentModeNote(advice.document) : documentModeSuggestion(advice.document)) : '',
  };
}

interface Rule { text: string; category: ManualCategory }
interface TextInput { text: string; rules: Rule[]; off: string[]; style: TextMaskStyle }

function analyzeText({ text, rules, off, style }: TextInput) {
  const disabled = new Set(off);
  const spans: (MaskSpan & { id: string; text: string })[] = detect(text).map((span) => {
    const id = `${span.type}:${span.start}:${span.end}`;
    return { id, type: span.type, start: span.start, end: span.end, text: span.text, selected: !disabled.has(id) };
  });
  const manual: MaskSpan[] = rules.flatMap((rule) => scanManualRules(text, [rule.text]).ranges
    .map((range) => ({ ...range, type: rule.category, selected: true, manual: true })));
  return {
    masked: maskTextBySpans(text, [...spans, ...manual], style, piiTypeLabel),
    items: spans.map((span) => ({ id: span.id, label: piiTypeLabel(span.type), text: span.text, selected: span.selected })),
    counts: rules.map((rule) => scanManualRules(text, [rule.text]).counts[0] ?? 0),
  };
}

const call = <T>(run: (input: T) => unknown) => (json: string): string => JSON.stringify(run(JSON.parse(json) as T));

(globalThis as unknown as Record<string, unknown>).pii = {
  image: call(analyzeImage),
  text: call(analyzeText),
  categories: () => JSON.stringify(MANUAL_CATEGORIES),
};
