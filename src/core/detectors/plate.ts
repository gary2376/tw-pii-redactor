import type { Candidate } from './types.ts';
import { BOUNDED_SEPARATOR, candidate, forEachBoundedToken, hasContext, repairOcrDigits } from './utils.ts';

const PLATE_PATTERN = new RegExp(`(?<![A-Za-z0-9])(?:(?:[A-Z]${BOUNDED_SEPARATOR}){2,3}-${BOUNDED_SEPARATOR}(?:[0-9OIl]${BOUNDED_SEPARATOR}){2,3}[0-9OIl]|(?:[0-9OIl]${BOUNDED_SEPARATOR}){2,3}[0-9OIl]${BOUNDED_SEPARATOR}-${BOUNDED_SEPARATOR}(?:[A-Z]${BOUNDED_SEPARATOR}){1,2}[A-Z])(?![A-Za-z0-9])`, 'g');
const PLATE_CONTEXT = /車牌|车牌|牌照|車號|车号/i;

function normalizedPlate(value: string): string {
  const compacted = value.replace(/[\s.]/g, '').toUpperCase();
  const [left = '', right = ''] = compacted.split('-');
  if (/^[A-Z]{2,3}$/.test(left)) return left + '-' + repairOcrDigits(right);
  return repairOcrDigits(left) + '-' + right;
}

export function detectPlates(text: string): Candidate[] {
  const found: Candidate[] = [];
  forEachBoundedToken(text, PLATE_PATTERN, 32, { following: /[0-9OIl]/ }, (start, end, match) => {
    const normalized = normalizedPlate(match[0]);
    if (!/^(?:[A-Z]{2,3}-\d{3,4}|\d{3,4}-[A-Z]{2,3})$/.test(normalized)) return;
    const ocrCorrected = /[OIL]/.test(match[0].replace(/[\s.]/g, '').replace(/^[A-Z]{2,3}-/, '').replace(/-[A-Z]{2,3}$/, ''));
    if (ocrCorrected && !hasContext(text, start, end, PLATE_CONTEXT)) return;
    found.push(candidate('plate', start, end, 0.88, '台灣車牌常見格式', 'loose'));
  });
  return found;
}
