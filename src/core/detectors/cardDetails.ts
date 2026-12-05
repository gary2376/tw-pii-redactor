import type { Candidate } from './types.ts';
import { CODE_VALUE, cardNumberRuns, expiryRuns, hasCardWords, hasExpiryLabel, hasSignaturePanelCaption, lineWindow, signatureCodeSpans } from './card-context.ts';
import { candidate, forEachCapture, splitLines } from './utils.ts';

const LABEL_LINES_ABOVE = 2;
const CVV_LABEL = new RegExp(String.raw`(?<![A-Za-z])(?:CVV2?|CVC2?)(?![A-Za-z])[ \t]{0,2}[:：]?[ \t]{0,2}(${CODE_VALUE})`, 'gid');
const CID_LABEL = new RegExp(String.raw`(?<![A-Za-z])CID(?![A-Za-z])[ \t]{0,2}[:：]?[ \t]{0,2}(${CODE_VALUE})`, 'gid');
const CHINESE_CODE_LABEL = new RegExp(String.raw`(?:(?:背面)?(?:末|後|后)?(?:3|三)碼|安全[碼码])[ \t]{0,2}[:：]?[ \t]{0,2}(${CODE_VALUE})`, 'gd');
const ENGLISH_CODE_LABEL = new RegExp(String.raw`(?<![A-Za-z])(?:security[ \t]?code|signature)(?![A-Za-z])[ \t]{0,2}[:：]?[ \t]{0,2}(${CODE_VALUE})`, 'gid');

const hasCardSurface = (window: string): boolean => hasCardWords(window) || hasSignaturePanelCaption(window) || cardNumberRuns(window).length > 0 || expiryRuns(window).length > 0;

/**
 * MM/YY, MM/YYYY and MM/YY-MM/YY validity dates. A date counts with a validity label on its line or just above,
 * or when a card-number-shaped token sits within a few lines; a brand word alone does not vouch for a short date.
 */
export function detectCardExpiry(text: string): Candidate[] {
  return expiryRuns(text).flatMap(({ start, end }) => {
    const labelled = hasExpiryLabel(lineWindow(text, start, end, LABEL_LINES_ABOVE));
    if (!labelled && cardNumberRuns(lineWindow(text, start, end)).length === 0) return [];
    return [candidate('cardExpiry', start, end, 0.8, '有效期限標籤或卡號外形的 token 附近的 MM/YY 日期', 'context')];
  });
}

/** CVV and CVC stand alone; CID and the Chinese labels need card words, a card number or an expiry date nearby. */
export function detectCardSecurityCodes(text: string): Candidate[] {
  const found: Candidate[] = [];
  forEachCapture(text, CVV_LABEL, undefined, (_value, start, end) => {
    found.push(candidate('cardSecurityCode', start, end, 0.85, 'CVV／CVC 標籤後的 3–4 位數', 'context'));
  });
  for (const label of [CID_LABEL, CHINESE_CODE_LABEL, ENGLISH_CODE_LABEL]) {
    forEachCapture(text, label, undefined, (_value, start, end) => {
      if (!hasCardSurface(lineWindow(text, start, end))) return;
      found.push(candidate('cardSecurityCode', start, end, 0.8, '卡片字樣、卡號或有效期限附近的安全碼標籤與 3–4 位數', 'context'));
    });
  }
  const lines = splitLines(text);
  for (const { line, start, end } of signatureCodeSpans(lines.map((entry) => entry.text))) {
    const origin = lines[line]?.start ?? 0;
    found.push(candidate('cardSecurityCode', origin + start, origin + end, 0.78, '簽名欄標示同行行尾或下方行尾的 3–4 位數（卡片背面的安全碼位置）', 'context'));
  }
  return found;
}
