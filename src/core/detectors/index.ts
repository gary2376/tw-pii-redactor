import { detectAddresses } from './address.ts';
import { detectArcs } from './arc.ts';
import { detectCardExpiry, detectCardSecurityCodes } from './cardDetails.ts';
import { detectBirthDates } from './dateBirth.ts';
import { detectEmails } from './email.ts';
import { detectFinancialIdentifiers } from './financial.ts';
import { detectLicenseNumbers } from './licenseNumber.ts';
import { detectLineIds } from './lineId.ts';
import { detectNames } from './name.ts';
import { detectNhiCards } from './nhi.ts';
import { normalizeForDetection } from './normalize.ts';
import { detectPassports } from './passport.ts';
import { detectPhones } from './phone.ts';
import { detectPostalAccounts } from './postal.ts';
import { detectPlates } from './plate.ts';
import { detectSecrets } from './secrets.ts';
import { detectTaiwanIds } from './taiwanId.ts';
import { detectTrackingAndOrders } from './trackingOrder.ts';
import type { Candidate, EvidenceLevel, Span } from './types.ts';

export type { EvaluatedPiiType, PiiType, Span } from './types.ts';
export { normalizeForDetection, normalizeOcrChinese } from './normalize.ts';
export { isValidArc, isValidTaiwanId, isValidTaxId, passesLuhn } from './validators.ts';

const EVIDENCE_PRIORITY: Readonly<Record<EvidenceLevel, number>> = {
  checksum: 3,
  context: 2,
  loose: 1,
};

export function resolveOverlaps(candidates: Candidate[]): Candidate[] {
  const rank = (left: Candidate, right: Candidate): number =>
    EVIDENCE_PRIORITY[right.evidence] - EVIDENCE_PRIORITY[left.evidence]
    || right.confidence - left.confidence
    || (right.end - right.start) - (left.end - left.start)
    || left.start - right.start;
  const ordered = [...candidates].sort((left, right) => left.start - right.start || left.end - right.end);
  const resolved: Candidate[] = [];
  let component: Candidate[] = [];
  let componentEnd = -1;

  const resolveComponent = (): void => {
    if (component.length === 0) return;
    const winner = [...component].sort(rank)[0];
    if (!winner) return;
    resolved.push({
      ...winner,
      start: Math.min(...component.map((item) => item.start)),
      end: Math.max(...component.map((item) => item.end)),
    });
  };

  for (const item of ordered) {
    if (component.length > 0 && item.start >= componentEnd) {
      resolveComponent();
      component = [];
      componentEnd = -1;
    }
    component.push(item);
    componentEnd = Math.max(componentEnd, item.end);
  }
  resolveComponent();
  return resolved.sort((left, right) => left.start - right.start || left.end - right.end);
}

const DETECTORS: readonly ((text: string) => Candidate[])[] = [
  detectTaiwanIds,
  detectArcs,
  detectPhones,
  detectFinancialIdentifiers,
  detectPlates,
  detectAddresses,
  detectEmails,
  detectBirthDates,
  detectLineIds,
  detectTrackingAndOrders,
  detectSecrets,
  detectNames,
  detectPassports,
  detectNhiCards,
  detectCardExpiry,
  detectCardSecurityCodes,
  detectPostalAccounts,
  detectLicenseNumbers,
];

export function detect(raw: string): Span[] {
  const normalized = normalizeForDetection(raw);
  const candidates = resolveOverlaps(DETECTORS.flatMap((run) => run(normalized.text)));

  return candidates.map((item) => {
    const start = normalized.rawOffsets[item.start];
    const end = normalized.rawOffsets[item.end];
    if (start === undefined || end === undefined) {
      throw new RangeError(`Cannot restore normalized span ${item.start}:${item.end}`);
    }
    return {
      type: item.type,
      start,
      end,
      text: raw.slice(start, end),
      source: 'rule',
      confidence: item.confidence,
      reason: item.reason,
    };
  });
}

export function maskText(raw: string, style: 'tag' | 'block' = 'tag'): string {
  const spans = detect(raw);
  let result = '';
  let cursor = 0;
  for (const span of spans) {
    result += raw.slice(cursor, span.start);
    result += style === 'tag' ? `[${span.type}]` : '█'.repeat(span.end - span.start);
    cursor = span.end;
  }
  return result + raw.slice(cursor);
}
