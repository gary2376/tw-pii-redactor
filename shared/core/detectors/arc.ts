import type { Candidate } from './types.ts';
import { isValidArc } from './validators.ts';
import { BOUNDED_SEPARATOR, candidate, compactCode, forEachBoundedToken, hasContext, repairOcrDigits } from './utils.ts';

const ARC_PATTERN = new RegExp(`(?<![A-Za-z0-9])[A-Z]${BOUNDED_SEPARATOR}(?:[89]|[A-D])(?:${BOUNDED_SEPARATOR}[0-9OIl]){8}(?![A-Za-z0-9])`, 'g');
const ARC_CONTEXT = /居留證|居留证|ARC|統一證號|统一证号/i;

export function detectArcs(text: string): Candidate[] {
  const found: Candidate[] = [];
  forEachBoundedToken(text, ARC_PATTERN, 48, { following: /[0-9OIl]/ }, (start, end, match) => {
    const compacted = compactCode(match[0]).toUpperCase();
    const normalized = compacted.slice(0, 2) + repairOcrDigits(compacted.slice(2));
    const checksum = isValidArc(normalized);
    const contextual = hasContext(text, start, end, ARC_CONTEXT);
    if (!contextual) return;
    found.push(candidate(
      'arc', start, end,
      checksum ? 0.99 : 0.7,
      checksum ? '居留證格式且檢查碼正確' : '居留證上下文；檢查碼未通過',
      checksum ? 'checksum' : 'context',
    ));
  });
  return found;
}
