import { detect, type PiiType } from '../detectors/index.ts';
import { boxesForSpan, buildOcrDocument, clampBox, refineSpanBox, type PixelRaster } from './geometry.ts';
import type { OcrBox, OcrResult } from './types.ts';

export interface OcrSuggestion {
  box: OcrBox;
  type: PiiType | 'allText';
  confidence: number;
  text: string;
  source: 'rule';
}

const HIGH_SENSITIVITY_IDENTIFIERS: ReadonlySet<PiiType> = new Set<PiiType>([
  'taiwanId',
  'arc',
  'creditCard',
  'bankAccount',
  'passportNumber',
  'passportMrz',
  'nhiCardNumber',
  'licenseNumber',
  'cardSecurityCode',
  'apiKey',
  'smsCode',
  'mobile',
  'landline',
  'tracking',
  'order',
]);

export function suggestionsFromOcr(
  result: OcrResult,
  coverAllText: boolean,
  pixels?: PixelRaster,
): OcrSuggestion[] {
  if (coverAllText) {
    return result.lines.map((line) => ({
      box: line.box,
      type: 'allText',
      confidence: line.confidence,
      text: line.text,
      source: 'rule',
    }));
  }

  const document = buildOcrDocument(result.lines);
  const spans = detect(document.text);
  return spans.flatMap((span) => boxesForSpan(document, span.start, span.end).map((mapped) => {
    const line = result.lines[mapped.lineIndex];
    const characterCount = line ? Math.max(1, Array.from(line.text).length) : 1;
    const box = pixels && line && !line.rotated
      ? refineSpanBox(
        pixels,
        line.box,
        [mapped.box.x, mapped.box.x + mapped.box.width],
        {
          estimatedCharacterWidth: line.box.width / characterCount,
          minExtensionCharacters: HIGH_SENSITIVITY_IDENTIFIERS.has(span.type) ? 1 : 0,
        },
      )
      : mapped.box;
    return {
      box: clampBox(line?.coverWholeLine ? line.box : box, result),
      type: span.type,
      confidence: Math.min(span.confidence, mapped.confidence),
      text: span.text,
      source: span.source,
    };
  }));
}
