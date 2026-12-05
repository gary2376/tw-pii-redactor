import type { Candidate } from './types.ts';
import { candidate, forEachMatch } from './utils.ts';

const BRANCH_LABEL = /局[號号]/;
const ACCOUNT_LABEL = /[帳账帐悵]{1,2}[號号]/;
/** Post office numbers are 7 digits each; OCR drops one and reads zeros as letters. */
const NUMBER_GROUP = /(?<![0-9A-Za-z])[0-9OoIl]{6,8}(?![0-9A-Za-z])/g;
const MIN_READ_DIGITS = 3;
/** Passbooks print the values right under the labels. */
const VALUE_LINES_BELOW_LABEL = 3;

const withoutBlanks = (line: string): string => line.replace(/[ \t　]/g, '');

export const hasPostalLabel = (line: string): boolean => {
  const compact = withoutBlanks(line);
  return BRANCH_LABEL.test(compact) || ACCOUNT_LABEL.test(compact);
};

export interface NumberGroup {
  start: number;
  end: number;
}

export function postalNumberGroups(line: string): NumberGroup[] {
  const groups: NumberGroup[] = [];
  forEachMatch(line, NUMBER_GROUP, (match) => {
    if ((match[0].match(/\d/g)?.length ?? 0) >= MIN_READ_DIGITS) groups.push({ start: match.index, end: match.index + match[0].length });
  });
  return groups;
}

const isBare = (line: string, groups: readonly NumberGroup[]): boolean =>
  groups.length === 1 && withoutBlanks(line).length === (groups[0] ? groups[0].end - groups[0].start : 0);

/**
 * The 局號 and 帳號 of a post office passbook: both labels on one line or on neighbouring lines, then
 * seven-digit values on that line or the few below it, as a pair on one line or each alone.
 */
export function detectPostalAccounts(text: string): Candidate[] {
  const lines = text.split('\n');
  let offset = 0;
  const starts = lines.map((line) => { const start = offset; offset += line.length + 1; return start; });
  const found = new Map<number, Candidate>();
  lines.forEach((label, at) => {
    if (!BRANCH_LABEL.test(withoutBlanks(label))) return;
    const hasAccountLabel = [at - 1, at, at + 1].some((near) => ACCOUNT_LABEL.test(withoutBlanks(lines[near] ?? '')));
    if (!hasAccountLabel) return;
    for (let line = at; line <= Math.min(lines.length - 1, at + VALUE_LINES_BELOW_LABEL); line += 1) {
      const groups = postalNumberGroups(lines[line] ?? '');
      if (line !== at && groups.length < 2 && !isBare(lines[line] ?? '', groups)) continue;
      for (const group of groups) {
        const start = (starts[line] ?? 0) + group.start;
        found.set(start, candidate('bankAccount', start, (starts[line] ?? 0) + group.end, 0.8, '郵局存簿的局號或帳號；標籤旁的 7 碼數字', 'context'));
      }
    }
  });
  return [...found.values()];
}
