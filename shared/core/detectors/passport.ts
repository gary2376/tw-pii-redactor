import { titleMatches } from './documents.ts';
import { detectFuzzyMrzLines, detectMrzLines, hasMrzStructure } from './mrz.ts';
import type { Candidate } from './types.ts';
import { BOUNDED_SEPARATOR, candidate, caseless, compactCode, forEachCapture, forEachMatch, labelValueGap } from './utils.ts';

const MRZ_PATTERN = /(?<![A-Z0-9<])[A-Z0-9<]{20,}<[A-Z0-9<]{8,}(?![A-Z0-9<])/g;
const LABELED_MRZ_PATTERN = new RegExp(`(?:MRZ|機讀區|机读区)${labelValueGap()}([A-Z0-9<](?:${BOUNDED_SEPARATOR}[A-Z0-9<]){27,87})`, 'gid');
const PASSPORT_PATTERN = new RegExp(`(?:護照|护照|${caseless('passport')}|${caseless('passeport')}|${caseless('passnummer')}|證件|证件)[^\\n]{0,20}?(?:\\r?\\n[ \\t\\u3000]{0,2})?((?:[A-Z]${BOUNDED_SEPARATOR}){0,3}\\d(?:${BOUNDED_SEPARATOR}\\d){5,8})(?!${BOUNDED_SEPARATOR}\\d)(?![/:]\\d)`, 'gd');

const PASSPORT_NUMBER_LABEL_SOURCE = `${caseless('passport')}[ \\t]{0,2}(?:${caseless('no')}|${caseless('number')})|護照號碼|护照号码|護照號`;
/** A number OCR read only in part (the owner covered the rest, the photo is small) is still a number when the label names it. */
const PARTIAL_NUMBER_PATTERN = new RegExp(`(?:${PASSPORT_NUMBER_LABEL_SOURCE})[ \\t]{0,2}[:：.]?[ \\t]{0,2}([A-Z]?\\d{3,5})(?![A-Za-z0-9])(?![/:]\\d)`, 'gd');
/** A blurred thumbnail reads `No` as two other letters, so the printed title word with up to three letters and a short digit run still counts; a year does not. */
const TITLE_GARBLED_LABEL_NUMBER = /(?<![A-Za-z])PASSPORT[ \t]{0,2}[A-Za-z]{1,3}[ \t]{0,2}((?!(?:19|20)\d\d(?!\d))\d{4,5})(?![A-Za-z0-9])(?![/:]\d)/gd;
/** The data page prints type, country code and number in one row: `P TWN 123456789`. */
const TYPE_COUNTRY_NUMBER_ROW = /(?<![A-Za-z0-9])P[ \t]{1,3}[A-Z]{3}[ \t]{1,3}([A-Z]?\d{4,9})(?![A-Za-z0-9])(?![/:]\d)/gd;
const MIN_MRZ_ALPHANUMERIC = 8;

const BARE_PASSPORT_LINE = /^[ \t]*([A-Z]\d{8}|\d{9})[ \t]*$/gmd;
const PASSPORT_NUMBER_LABEL = new RegExp(PASSPORT_NUMBER_LABEL_SOURCE);

/** `titleRelaxes` lets a passport or resident-card title relax the second-line fields; evidence that must vouch for such a title passes false. */
function mrzCandidates(text: string, titleRelaxes: boolean): Candidate[] {
  let titled: boolean | undefined;
  const nearTitle = (): boolean => titleRelaxes && (titled ??= titleMatches(text).some((rule) => rule.kind === 'passport' || rule.kind === 'residentCard'));
  const found: Candidate[] = [...detectMrzLines(text), ...detectFuzzyMrzLines(text, nearTitle)];
  forEachMatch(text, MRZ_PATTERN, (match) => {
    if ((match[0].match(/[A-Z0-9]/g)?.length ?? 0) < MIN_MRZ_ALPHANUMERIC) return;
    if (!hasMrzStructure(match[0], nearTitle())) return;
    found.push(candidate('passportMrz', match.index, match.index + match[0].length, 0.98, '護照 MRZ 長格式', 'context'));
  });
  forEachCapture(text, LABELED_MRZ_PATTERN, 160, (value, start, end) => {
    const normalized = compactCode(value);
    if (normalized.length < 30 || !normalized.includes('<')) return;
    found.push(candidate('passportMrz', start, end, 0.94, 'MRZ 標籤後的分隔長格式', 'context'));
  });
  return found;
}

function labeledNumbers(text: string): Candidate[] {
  const found: Candidate[] = [];
  forEachCapture(text, PASSPORT_PATTERN, 48, (value, start, end) => {
    if (!/^[A-Z]{0,3}\d{6,9}$/.test(compactCode(value))) return;
    found.push(candidate('passportNumber', start, end, 0.82, '護照或證件標籤附近的號碼', 'context'));
  });
  return found;
}

function partialNumbers(text: string): Candidate[] {
  const found: Candidate[] = [];
  forEachCapture(text, PARTIAL_NUMBER_PATTERN, undefined, (_value, start, end) => {
    found.push(candidate('passportNumber', start, end, 0.78, '護照號碼標籤後只讀到一部分的號碼', 'context'));
  });
  forEachCapture(text, TITLE_GARBLED_LABEL_NUMBER, undefined, (_value, start, end) => {
    found.push(candidate('passportNumber', start, end, 0.7, 'PASSPORT 字樣後讀壞標籤的短號碼', 'context'));
  });
  forEachCapture(text, TYPE_COUNTRY_NUMBER_ROW, undefined, (_value, start, end) => {
    found.push(candidate('passportNumber', start, end, 0.8, '護照資料頁「類別 國碼 號碼」列', 'context'));
  });
  return found;
}

function bareNumbers(text: string): Candidate[] {
  const found: Candidate[] = [];
  forEachCapture(text, BARE_PASSPORT_LINE, undefined, (_value, start, end) => {
    found.push(candidate('passportNumber', start, end, 0.8, '護照頁面上單獨一行的護照號碼格式', 'context'));
  });
  return found;
}

/**
 * Evidence that does not come from the word PASSPORT itself: an MRZ, or a Passport No label with a
 * number on the page. A title with a lone digit string proves nothing, so it is not counted here.
 */
export function passportEvidence(text: string): { mrz: boolean; number: boolean } {
  const number = (PASSPORT_NUMBER_LABEL.test(text) && (labeledNumbers(text).length > 0 || bareNumbers(text).length > 0)) || partialNumbers(text).length > 0;
  return { mrz: mrzCandidates(text, false).length > 0, number };
}

export function detectPassports(text: string): Candidate[] {
  const mrz = mrzCandidates(text, true);
  const labeled = labeledNumbers(text);
  const found = [...mrz, ...labeled, ...partialNumbers(text)];
  const titled = titleMatches(text).some((rule) => rule.kind === 'passport');
  if (titled && (mrz.length > 0 || labeled.length > 0 || PASSPORT_NUMBER_LABEL.test(text))) found.push(...bareNumbers(text));
  return found;
}
