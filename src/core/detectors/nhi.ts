import { titleMatches } from './documents.ts';
import type { Candidate } from './types.ts';
import { candidate, forEachMatch, hasContext } from './utils.ts';

const NHI_NUMBER = /(?<!\d[ \t]{0,2})\d{4}[ \t]{0,2}\d{4}[ \t]{0,2}\d{4}(?![ \t]{0,2}\d)/g;
const NHI_LABEL = /健保|全民健康保險|NATIONAL[ \t]{0,2}HEALTH[ \t]{0,2}INSURANCE/i;
const LABEL_RADIUS = 40;

export function detectNhiCards(text: string): Candidate[] {
  const found: Candidate[] = [];
  let nhiPage: boolean | undefined;
  forEachMatch(text, NHI_NUMBER, (match) => {
    const start = match.index;
    const end = start + match[0].length;
    nhiPage ??= titleMatches(text).some((rule) => rule.kind === 'nhiCard');
    if (nhiPage || hasContext(text, start, end, NHI_LABEL, LABEL_RADIUS)) {
      found.push(candidate('nhiCardNumber', start, end, 0.9, '健保標籤或健保卡頁面上的 12 位卡號', 'context'));
    }
  });
  return found;
}
