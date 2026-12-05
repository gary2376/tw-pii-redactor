import type { Candidate } from './types.ts';
import { hasAccountLabel } from './financial.ts';
import { BOUNDED_LABEL_GAP, BOUNDED_SEPARATOR, candidate, compactCode, forEachBoundedToken, hasContext, repairOcrDigits } from './utils.ts';

/** `886`, `+886`, `(+886)`: each parenthesis is optional because OCR drops either. */
const COUNTRY_CODE = String.raw`\(?\+?8${BOUNDED_SEPARATOR}8${BOUNDED_SEPARATOR}6${BOUNDED_SEPARATOR}\)?${BOUNDED_SEPARATOR}`;
const MOBILE_PATTERN = new RegExp(`(?<![A-Za-z0-9])(?:${COUNTRY_CODE}|0${BOUNDED_SEPARATOR})9(?:${BOUNDED_SEPARATOR}\\d){8}(?![A-Za-z0-9])`, 'g');
const LANDLINE_PATTERN = new RegExp(`(?<![A-Za-z0-9])(\\(?[0O]${BOUNDED_SEPARATOR}[2-8]\\)?(?:${BOUNDED_SEPARATOR}[0-9OIl]){7,8})(?:${BOUNDED_LABEL_GAP}(?:#|分機|分机|ext\\.?)${BOUNDED_LABEL_GAP}[0-9OIl](?:${BOUNDED_SEPARATOR}[0-9OIl]){0,5})?(?![A-Za-z0-9])`, 'gi');
const DECIMAL_TOKEN = /^\d{1,3}\.\d{1,2}$/;
const PHONE_PREFIX_DECIMAL = /^0\d\.\d{1,2}$/;

/** Price rows and scores carry two or more separate decimal tokens. A lone decimal-shaped group inside a candidate that already has phone grouping and digit count stays a phone; a leading one only as `09.12` or `02.23`. A 10-digit price row beginning 09 is the accepted false positive. */
function isDecimalRun(candidateText: string): boolean {
  const tokens = candidateText.split(/[ \t\u3000\r\n-]+/).filter(Boolean);
  const decimals = tokens.filter((token) => DECIMAL_TOKEN.test(token));
  if (decimals.length > 1) return true;
  const [only] = decimals;
  return only !== undefined && tokens[0] === only && !PHONE_PREFIX_DECIMAL.test(only);
}
const LANDLINE_CONTEXT = /市話|市话|市內電話|市内电话|公司電話|公司电话|辦公室電話|办公室电话|聯絡電話|联络电话|電話|电话|tel|phone/i;

export function detectPhones(text: string): Candidate[] {
  const found: Candidate[] = [];
  forEachBoundedToken(text, MOBILE_PATTERN, 48, { preceding: /\d/ }, (start, end, match) => {
    if (isDecimalRun(match[0])) return;
    found.push(candidate('mobile', start, end, 0.94, '台灣手機號碼格式', 'loose'));
  });
  forEachBoundedToken(text, LANDLINE_PATTERN, 64, { preceding: /[0-9OIl]/ }, (start, end, match) => {
    const core = match[1] ?? '';
    if (isDecimalRun(core)) return;
    const digits = repairOcrDigits(compactCode(core).replace(/[()]/g, ''));
    if (digits.startsWith('0800') || digits.startsWith('09') || !/^0[2-8]\d{7,8}$/.test(digits)) return;
    if (hasAccountLabel(text, start, end)) return;
    const repairedOcr = /[OIl]/i.test(match[0]);
    if (repairedOcr && !hasContext(text, start, end, LANDLINE_CONTEXT)) return;
    found.push(candidate(
      'landline', start, end,
      repairedOcr ? 0.76 : 0.9,
      repairedOcr ? '市話上下文中的 OCR 數字修復格式' : '台灣市內電話格式（含有界分機）',
      repairedOcr ? 'context' : 'loose',
    ));
  });
  return found;
}
