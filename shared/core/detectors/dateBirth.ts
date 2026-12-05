import type { Candidate } from './types.ts';
import { DocumentPage } from './document-evidence.ts';
import { bareRocDate, compactLine } from './documents.ts';
import { BOUNDED_SEPARATOR, boundedLineStart, candidate, caseless, forEachMatch, hasBoundedSeparators, repairOcrDigits } from './utils.ts';

const OCR_DIGIT = '[0-9OIl]';
const ROC_DATE = `民${BOUNDED_SEPARATOR}國${BOUNDED_SEPARATOR}(?:${OCR_DIGIT}${BOUNDED_SEPARATOR}){1,2}${OCR_DIGIT}${BOUNDED_SEPARATOR}年${BOUNDED_SEPARATOR}(?:${OCR_DIGIT}${BOUNDED_SEPARATOR})?${OCR_DIGIT}${BOUNDED_SEPARATOR}月${BOUNDED_SEPARATOR}(?:${OCR_DIGIT}${BOUNDED_SEPARATOR})?${OCR_DIGIT}${BOUNDED_SEPARATOR}日`;
const WESTERN_DATE = (yearDigits: number) => `(?<![A-Za-z0-9])(?:${OCR_DIGIT}${BOUNDED_SEPARATOR}){${yearDigits - 1}}${OCR_DIGIT}${BOUNDED_SEPARATOR}[/.-]${BOUNDED_SEPARATOR}(?:${OCR_DIGIT}${BOUNDED_SEPARATOR})?${OCR_DIGIT}${BOUNDED_SEPARATOR}[/.-]${BOUNDED_SEPARATOR}(?:${OCR_DIGIT}${BOUNDED_SEPARATOR})?${OCR_DIGIT}(?![A-Za-z0-9])`;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].map(caseless).join('|');
const ENGLISH_DAY_FIRST = `(?<![A-Za-z0-9])\\d{1,2}[ \\t.-]{0,3}(?:${MONTHS})[ \\t.-]{0,3}\\d{4}(?![A-Za-z0-9])`;
const ENGLISH_MONTH_FIRST = `(?<![A-Za-z0-9])(?:${MONTHS})[A-Za-z]{0,6}\\.?[ \\t.-]{0,3}\\d{1,2}[ \\t,.-]{0,3}\\d{4}(?![A-Za-z0-9])`;
const ENGLISH_DATE = `${ENGLISH_DAY_FIRST}|${ENGLISH_MONTH_FIRST}`;
const DATE_PATTERN = new RegExp(`${ROC_DATE}|${WESTERN_DATE(4)}|${WESTERN_DATE(3)}|${ENGLISH_DATE}`, 'g');
const ENGLISH_DATE_PATTERN = new RegExp(ENGLISH_DATE, 'g');
const BIRTH_LABEL = /出生(?!地|證明)|生日|DOB|date[ \t\u3000]{0,2}of[ \t\u3000]{0,2}birth/i;
const BIRTH_CONTEXT = /出生(?:日期)?|生日|生於|生于|年月日|DOB|date[ \t\u3000]{0,2}of[ \t\u3000]{0,2}birth|birth/gi;
const ISSUE_OR_EXPIRY_LABEL = /發證|发证|發照|核發|換發|補發|有效|期限|效期|屆滿|到期|issue|expir|valid/i;
const NEGATED_CONTEXT = /(?:不是|並非|并非|非|不屬於|不属于)[ \t\u3000]{0,2}$/i;

const MAX_LABEL_LINE_LOOKBACK = 200;

function hasBirthContextBefore(text: string, start: number): boolean {
  const windowStart = Math.max(0, start - 32);
  const prefix = text.slice(windowStart, start);
  BIRTH_CONTEXT.lastIndex = 0;
  const matches = [...prefix.matchAll(BIRTH_CONTEXT)];
  const last = matches.at(-1);
  if (!last || last.index === undefined) return false;
  if (NEGATED_CONTEXT.test(prefix.slice(0, last.index))) return false;
  const contextEnd = windowStart + last.index + last[0].length;
  const labelLine = text.slice(boundedLineStart(text, windowStart + last.index + 1, MAX_LABEL_LINE_LOOKBACK), contextEnd);
  if (ISSUE_OR_EXPIRY_LABEL.test(labelLine)) return false;
  const gap = text.slice(contextEnd, start);
  return /^(?:\s|日期|年|[:：=，,、/／]|是|為|为)*$/i.test(gap);
}

function isPlausibleDate(value: string): boolean {
  const normalized = repairOcrDigits(value.replace(/\s/g, ''));
  const roc = /^民國(\d{2,3})年(\d{1,2})月(\d{1,2})日$/.exec(normalized);
  const western = /^(\d{3,4})[/.-](\d{1,2})[/.-](\d{1,2})$/.exec(normalized);
  const compact = value.replace(/\s+/g, ' ').trim();
  const english = /^(\d{1,2})[ .-]*([a-z]{3})[ .-]*(\d{4})$/i.exec(compact) ?? /^[a-z]{3}[a-z]{0,6}\.?[ .-]*(\d{1,2})[ ,.-]*(\d{4})$/i.exec(compact);
  if (english) {
    const day = Number(english[1]);
    const year = Number(english.at(-1));
    return day >= 1 && day <= 31 && year >= 1900 && year <= 2100;
  }
  const match = roc ?? western;
  if (!match) return false;
  const month = Number(match[2]);
  const day = Number(match[3]);
  return month >= 1 && month <= 12 && day >= 1 && day <= 31;
}

const MAX_LABEL_LENGTH = 16;
/** An unlabeled date counts as a birth date only this close to a checksum-valid ID line. */
const BIRTH_DATE_ID_DISTANCE = 2;

type DateLabel = 'birth' | 'other';

/** A short line without digits that names a date field. A line holding both a birth and an issue word is read as birth, the side that over-masks. */
function dateLabel(line: string): DateLabel | undefined {
  const compact = compactLine(line);
  if (compact.length === 0 || compact.length > MAX_LABEL_LENGTH || /\d/.test(compact)) return undefined;
  if (BIRTH_LABEL.test(line)) return 'birth';
  return ISSUE_OR_EXPIRY_LABEL.test(line) ? 'other' : undefined;
}

/**
 * Pairs each bare date line with the date label it answers. OCR often prints the labels first and the
 * values later, so when the counts match the n-th value belongs to the n-th label. When they differ the
 * order is unreliable and only a value directly under its label is paired.
 */
function pairDateLabels(lines: readonly string[], dateLines: readonly number[]): Map<number, DateLabel> {
  const labels = lines.map(dateLabel);
  const ordered = labels.flatMap((label) => label ? [label] : []);
  const paired = new Map<number, DateLabel>();
  dateLines.forEach((line, order) => {
    const label = ordered.length === dateLines.length ? ordered[order] : labels[line - 1];
    if (label) paired.set(line, label);
  });
  return paired;
}

/**
 * A bare yy/mm/dd line is a birth date when its label says birth. A value that pairs with an issue, expiry or
 * other label is not. With no label at all it counts only on a confirmed document, right next to the ID line;
 * elsewhere it is left to 證件模式, which masks all text anyway.
 */
function detectPageBirthDates(text: string, found: Candidate[]): void {
  const lines = text.split('\n');
  const dateLines = lines.flatMap((line, index) => bareRocDate(line) === null ? [] : [index]);
  if (dateLines.length === 0) return;
  const paired = pairDateLabels(lines, dateLines);
  const page = new DocumentPage(lines);
  let confirmed: boolean | undefined;
  let offset = 0;
  const starts = lines.map((line) => { const start = offset; offset += line.length + 1; return start; });
  for (const line of dateLines) {
    const label = paired.get(line);
    const isBirth = label !== undefined
      ? label === 'birth'
      : (confirmed ??= page.assess().confirmed !== null) && page.validIdNear(line, BIRTH_DATE_ID_DISTANCE);
    if (!isBirth) continue;
    const value = bareRocDate(lines[line] ?? '') ?? '';
    const start = (starts[line] ?? 0) + (lines[line] ?? '').indexOf(value);
    found.push(candidate('dateBirth', start, start + value.length, 0.8, '證件頁面上單獨一行的民國日期', 'context'));
  }
}

const WHOLE_LINE_ROC_DATE = new RegExp(`^[ \\t]*(${ROC_DATE})[ \\t]*$`);

/**
 * On the old ID card front OCR often drops the 出生年月日 label and leaves the birth date alone on its line.
 * A line that is only a 民國 date counts as the birth date on a page confirmed as an ID card; the issue date
 * shares its line with the 發證日期 label and the issuing city, so it is not one.
 */
function detectLoneChineseBirthDates(text: string, found: Candidate[]): void {
  if (!text.includes('民')) return;
  const lines = text.split('\n');
  const hits = lines.flatMap((line, index) => {
    const match = WHOLE_LINE_ROC_DATE.exec(line);
    return match && isPlausibleDate(match[1] ?? '') ? [{ index, value: match[1] ?? '' }] : [];
  });
  if (hits.length === 0 || new DocumentPage(lines).assess().confirmed !== 'idCard') return;
  let offset = 0;
  const starts = lines.map((line) => { const start = offset; offset += line.length + 1; return start; });
  for (const { index, value } of hits) {
    const start = (starts[index] ?? 0) + (lines[index] ?? '').indexOf(value);
    found.push(candidate('dateBirth', start, start + value.length, 0.78, '身分證頁面上單獨一行的民國日期（出生標籤被 OCR 漏讀）', 'context'));
  }
}

/** Lines around a date that print an issue, validity or expiry label: the date answers that label, not 出生. */
const MAX_ENGLISH_DATES = 200;
const DATE_LABEL_REACH_BEFORE = 2;
const DATE_LABEL_REACH_AFTER = 1;

/**
 * An international permit prints the holder's birth date as a bare month-name date under the names, with no
 * label. On a confirmed document page such a date is the birth date unless an issue, validity or expiry label
 * sits on its line or just around it.
 */
function detectDocumentEnglishDates(text: string, found: Candidate[]): void {
  const hits: RegExpExecArray[] = [];
  forEachMatch(text, ENGLISH_DATE_PATTERN, (match) => {
    if (hits.length < MAX_ENGLISH_DATES && isPlausibleDate(match[0])) hits.push(match);
  });
  if (hits.length === 0) return;
  const lines = text.split('\n');
  if (new DocumentPage(lines).assess().confirmed === null) return;
  const starts: number[] = [];
  let offset = 0;
  for (const line of lines) { starts.push(offset); offset += line.length + 1; }
  let line = 0;
  for (const match of hits) {
    while (line + 1 < lines.length && (starts[line + 1] ?? Infinity) <= match.index) line += 1;
    const around = lines.slice(Math.max(0, line - DATE_LABEL_REACH_BEFORE), line + DATE_LABEL_REACH_AFTER + 1);
    if (around.some((text) => ISSUE_OR_EXPIRY_LABEL.test(text))) continue;
    found.push(candidate('dateBirth', match.index, match.index + match[0].length, 0.8, '證件頁面上沒有標籤的英文月份日期', 'context'));
  }
}

export function detectBirthDates(text: string): Candidate[] {
  const found: Candidate[] = [];
  detectDocumentEnglishDates(text, found);
  detectPageBirthDates(text, found);
  detectLoneChineseBirthDates(text, found);
  forEachMatch(text, DATE_PATTERN, (match) => {
    if (!hasBoundedSeparators(match[0], 48) || !hasBirthContextBefore(text, match.index) || !isPlausibleDate(match[0])) return;
    found.push(candidate('dateBirth', match.index, match.index + match[0].length, 0.86, '出生或生日上下文中的日期', 'context'));
  });
  return found;
}
