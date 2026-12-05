import type { Candidate } from './types.ts';
import { candidate, caseless, forEachCapture, labelValueGap } from './utils.ts';

const LABELS = [
  `${caseless('international')}[ \\t]{0,2}${caseless('driving')}[ \\t]{0,2}${caseless('permit')}[ \\t]{0,2}(?:${caseless('no')}|${caseless('number')})\\.?`,
  `${caseless('no')}\\.?[ \\t]{0,2}${caseless('of')}[ \\t]{0,2}${caseless('domestic')}[ \\t]{0,2}(?:${caseless('driving')}[ \\t]{0,2})?(?:${caseless('permit')}|${caseless('licen')}[sc]e)\\.?`,
  '國際字第',
  '國[內内]駕(?:駛)?(?:執)?照(?:字)?[ \\t]?號(?:碼)?',
].join('|');
const VALUE = '((?:[A-Z]{1,2}[ \\t]?)?\\d(?:[ \\t-]?\\d){5,10})(?![ \\t]?\\d)(?![/:]\\d)';
const NUMBER_AFTER_LABEL = new RegExp(`(?:${LABELS})${labelValueGap('[:：.]?')}${VALUE}`, 'gd');
const MAX_VALUE_SPAN = 20;

/** The number an international driving permit prints beside its label, and the domestic licence number it cites. */
export function detectLicenseNumbers(text: string): Candidate[] {
  const found: Candidate[] = [];
  forEachCapture(text, NUMBER_AFTER_LABEL, MAX_VALUE_SPAN, (_value, start, end) => {
    found.push(candidate('licenseNumber', start, end, 0.85, '國際駕照或國內駕照字號標籤後的號碼', 'context'));
  });
  return found;
}
