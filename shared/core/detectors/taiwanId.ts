import type { Candidate } from './types.ts';
import { isValidTaiwanId } from './validators.ts';
import { BOUNDED_SEPARATOR, candidate, compactCode, forEachBoundedToken, hasContext, repairOcrDigits } from './utils.ts';

const ID_PATTERN = new RegExp(`(?<![A-Za-z0-9])[A-Z]${BOUNDED_SEPARATOR}[12Iil](?:${BOUNDED_SEPARATOR}[0-9OIl]){8}(?![A-Za-z0-9])`, 'g');
const ID_CONTEXT = /身分證|身份證|身分證字號|ID[ \t\u3000]{0,2}(?:no|number)?/i;

export function detectTaiwanIds(text: string): Candidate[] {
  const found: Candidate[] = [];
  forEachBoundedToken(text, ID_PATTERN, 48, { following: /[0-9OIl]/ }, (start, end, match) => {
    const compacted = compactCode(match[0]).toUpperCase();
    const normalized = (compacted[0] ?? '') + repairOcrDigits(compacted.slice(1));
    const checksum = isValidTaiwanId(normalized);
    const contextual = hasContext(text, start, end, ID_CONTEXT);
    if (/[OIL]/.test(compacted.slice(1)) && !checksum && !contextual) return;
    found.push(candidate(
      'taiwanId',
      start,
      end,
      checksum ? 0.99 : contextual ? 0.72 : 0.55,
      checksum ? '台灣身分證格式且檢查碼正確' : contextual ? '身分證上下文，但檢查碼未通過' : '身分證格式符合；依過度遮蔽策略保留',
      checksum ? 'checksum' : contextual ? 'context' : 'loose',
    ));
  });
  return found;
}
