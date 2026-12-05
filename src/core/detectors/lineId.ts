import type { Candidate } from './types.ts';
import { BOUNDED_LABEL_GAP, candidate, forEachCapture, labelValueGap, withoutBlanks } from './utils.ts';

const LINE_PATTERN = new RegExp(`(?:LINE${BOUNDED_LABEL_GAP}ID|賴${BOUNDED_LABEL_GAP}ID|賴)${labelValueGap('(?:是|為|为|:|：)?')}([A-Za-z0-9._-](?:${BOUNDED_LABEL_GAP}[A-Za-z0-9._-]){3,19})(?!${BOUNDED_LABEL_GAP}[A-Za-z0-9._-])`, 'gid');

export function detectLineIds(text: string): Candidate[] {
  const found: Candidate[] = [];
  forEachCapture(text, LINE_PATTERN, 64, (value, start, end) => {
    const length = withoutBlanks(value).length;
    if (length < 4 || length > 20) return;
    found.push(candidate('lineId', start, end, 0.84, 'LINE ID 標籤後的識別字串', 'context'));
  });
  return found;
}
