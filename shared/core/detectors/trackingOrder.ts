import type { Candidate } from './types.ts';
import { BOUNDED_SEPARATOR, candidate, compactCode, forEachCapture, labelValueGap } from './utils.ts';

const TRACKING_VALUE = String.raw`([A-Z0-9](?:${BOUNDED_SEPARATOR}[A-Z0-9]){11,15})(?!${BOUNDED_SEPARATOR}[A-Z0-9])`;
const TRACKING_PATTERN = new RegExp(`(?:物流[單单][號号]|[貨货][運运][單单][號号]|追[蹤踪][號号][碼码]?|[運运][單单][號号][碼码]?)${labelValueGap()}${TRACKING_VALUE}`, 'gid');
/** Words that also appear in status text (`已到貨`), so a number follows only after a colon. */
const SHIPPING_LABEL_PATTERN = new RegExp(`(?:到[貨货]|取件|物流|[運运]送|配送|[貨货][號号]|追[蹤踪][編编][號号])${labelValueGap('[：:]')}${TRACKING_VALUE}`, 'gid');
/** Two carrier letters, 10 to 13 digits and an optional check letter, as in `TW` + 12 digits + `K`. */
const TRACKING_SHAPE = /^[A-Z]{2}\d{10,13}[A-Z]?$/;
const ORDER_PATTERN = new RegExp(`[訂订][單单](?:[編编][號号]|[號号][碼码]?)?${labelValueGap()}([A-Z0-9](?:${BOUNDED_SEPARATOR}[A-Z0-9]){7,23})(?!${BOUNDED_SEPARATOR}[A-Z0-9])`, 'gid');

function labeledMatches(
  text: string,
  expression: RegExp,
  type: 'tracking' | 'order',
  maximumSpan: number,
  reason: string,
  valid: (value: string) => boolean,
): Candidate[] {
  const found: Candidate[] = [];
  const isValid = (value: string): boolean => valid(compactCode(value).toUpperCase());
  forEachCapture(text, expression, maximumSpan, (value, start, end) => {
    if (isValid(value)) {
      found.push(candidate(type, start, end, 0.82, reason, 'context'));
      return;
    }
    const firstLine = value.split(/\r?\n/)[0]?.trimEnd() ?? '';
    if (firstLine.length < value.length && isValid(firstLine)) found.push(candidate(type, start, start + firstLine.length, 0.82, reason, 'context'));
  });
  return found;
}

export function detectTrackingAndOrders(text: string): Candidate[] {
  return [
    ...[TRACKING_PATTERN, SHIPPING_LABEL_PATTERN].flatMap((pattern) =>
      labeledMatches(text, pattern, 'tracking', 64, '物流或追蹤標籤後的單號', (value) => TRACKING_SHAPE.test(value))),
    ...labeledMatches(text, ORDER_PATTERN, 'order', 96, '訂單標籤後的訂單號', (value) => /^[A-Z0-9-]{8,24}$/.test(value)),
  ];
}
