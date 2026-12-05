import type { Candidate } from './types.ts';
import { isTaiwanBankCode } from './bankCodes.ts';
import { hasCardFaceEvidence, hasCardWords, isExcludedNumber, isGroupedCardShape, lineWindow, looseNumberLines, maskedCardTokens } from './card-context.ts';
import { isValidTaxId, passesLuhn } from './validators.ts';
import { BOUNDED_SEPARATOR, candidate, hasBoundedSeparators, isFollowingBounded, isPrecedingBounded, compactCode, digitsOnly, forEachBoundedToken, forEachCapture, forEachMatch, hasContext, labelValueGap, repairOcrDigits } from './utils.ts';

const CARD_SEPARATOR = String.raw`(?:[ \t\u3000.\-]{1,3}(?:\r?\n[ \t\u3000.\-]{0,3})?|\r?\n[ \t\u3000.\-]{0,3})`;
/** Every run of digit groups, which may hold a card number together with amounts, dates or a second line; `cardRanges` picks the card out of it. */
const DIGIT_CHAIN = new RegExp(`(?<![A-Za-z0-9])[0-9OIl]+(?:${CARD_SEPARATOR}[0-9OIl]+)*(?![A-Za-z0-9])`, 'g');
const CHAIN_SPAN = 80;
const CARD_DIGITS = { min: 13, max: 19 };

interface Group {
  start: number;
  end: number;
  separatorBefore: string;
}

const groupsOf = (text: string, start: number, end: number): Group[] => {
  const groups: Group[] = [];
  let previousEnd = start;
  for (const match of text.slice(start, end).matchAll(/[0-9OIl]+/g)) {
    const groupStart = start + match.index;
    groups.push({ start: groupStart, end: groupStart + match[0].length, separatorBefore: text.slice(previousEnd, groupStart) });
    previousEnd = groupStart + match[0].length;
  }
  return groups;
};

/** Pairs written `12.50` or `03.2026`: the amount or month-year columns that sit beside a number on a statement row or a receipt. */
function isMoneyColumns(groups: readonly Group[], width: (group: Group) => number, neighbour: Group | undefined): boolean {
  if (groups.length === 0 || groups.length % 2 !== 0) return false;
  for (let index = 0; index < groups.length; index += 2) {
    const whole = groups[index];
    const cents = groups[index + 1];
    if (!whole || !cents || cents.separatorBefore !== '.') return false;
    const next = groups[index + 2] ?? neighbour;
    if (next?.separatorBefore === '.') return false;
    const [wholeWidth, centsWidth] = [width(whole), width(cents)];
    if (!(wholeWidth <= 4 && (centsWidth === 2 || (centsWidth === 4 && wholeWidth <= 2)))) return false;
  }
  return true;
}

/**
 * The card-shaped stretch of a digit chain. What lies outside it must be money columns or text on another
 * line; the longest such stretch of 13 to 19 digits wins, so an amount beside a real number no longer hides it.
 */
function cardRanges(text: string, chainStart: number, chainEnd: number): [number, number][] {
  const groups = groupsOf(text, chainStart, chainEnd);
  const width = (group: Group): number => group.end - group.start;
  let best: { from: number; to: number; digits: number } | undefined;
  for (let from = 0; from < groups.length; from += 1) {
    let digits = 0;
    for (let to = from; to < groups.length; to += 1) {
      const group = groups[to];
      if (!group) break;
      digits += width(group);
      if (digits > CARD_DIGITS.max) break;
      if (digits < CARD_DIGITS.min || (best && best.digits >= digits)) continue;
      const before = groups.slice(0, from);
      const after = groups.slice(to + 1);
      const leftOk = before.length === 0 || (groups[from]?.separatorBefore.includes('\n') ?? false) || isMoneyColumns(before, width, groups[from]);
      const rightOk = after.length === 0 || (after[0]?.separatorBefore.includes('\n') ?? false) || isMoneyColumns(after, width, undefined);
      const hasCents = groups.slice(from + 1, to + 1).some((inner) => inner.separatorBefore === '.' && width(inner) === 2);
      if (leftOk && rightOk && !hasCents) best = { from, to, digits };
    }
  }
  const first = best && groups[best.from];
  const last = best && groups[best.to];
  if (!first || !last) return [];

  // Preserve the best stretch, then look for separate cards across line breaks on either side.
  const previousBreak = text.slice(chainStart, first.start).lastIndexOf('\n');
  const nextBreak = text.slice(last.end, chainEnd).indexOf('\n');
  return [
    ...(previousBreak !== -1 ? cardRanges(text, chainStart, chainStart + previousBreak) : []),
    [first.start, last.end],
    ...(nextBreak !== -1 ? cardRanges(text, last.end + nextBreak + 1, chainEnd) : []),
  ];
}

/** A column of numbers is one chain too long to read whole: read each line, then a line with the next for a number wrapped over two. */
function columnCardRanges(text: string, chainStart: number, chain: string): [number, number][] {
  const lines = [...chain.matchAll(/[^\r\n]+/g)].map((line) => ({ from: chainStart + line.index, to: chainStart + line.index + line[0].length }));
  const read = (from: number, to: number): [number, number][] =>
    hasBoundedSeparators(text.slice(from, to), CHAIN_SPAN) ? cardRanges(text, from, to) : [];
  const own = lines.map((line) => read(line.from, line.to));
  const found = own.flat();
  for (let index = 0; index + 1 < lines.length; index += 1) {
    if (own[index]?.length || own[index + 1]?.length) continue;
    // A wrapped card keeps its digit groups; a column of bare numbers is a list of separate ids.
    if (![index, index + 1].some((at) => /[ \t\u3000.\-]/.test(text.slice(lines[at]!.from, lines[at]!.to).trim()))) continue;
    const wrapped = read(lines[index]!.from, lines[index + 1]!.to);
    // Do not skip the next line: this pair may fail validation later while the real number starts there.
    found.push(...wrapped);
  }
  return found.sort((left, right) => left[0] - right[0]);
}

function forEachCardToken(text: string, visit: (start: number, end: number) => void): void {
  for (const match of text.matchAll(DIGIT_CHAIN)) {
    const chainStart = match.index;
    const chainEnd = chainStart + match[0].length;
    const ranges = hasBoundedSeparators(match[0], CHAIN_SPAN) ? cardRanges(text, chainStart, chainEnd) : columnCardRanges(text, chainStart, match[0]);
    for (const [start, end] of ranges) {
      const trimmedLeft = start > chainStart;
      const trimmedRight = end < chainEnd;
      if (!trimmedLeft && !isPrecedingBounded(text, start, /[0-9OIl]/)) continue;
      if (!trimmedRight && !isFollowingBounded(text, end, /[0-9OIl]/)) continue;
      visit(start, end);
    }
  }
}
const CARD_CONTEXT = /信用卡|卡號|卡号|credit[ \t\u3000]{0,2}card/i;
const ACCOUNT_PATTERN = new RegExp(`(?<![A-Za-z0-9])\\d(?:${BOUNDED_SEPARATOR}\\d){9,15}(?![A-Za-z0-9])`, 'g');
const ACCOUNT_CONTEXT = new RegExp(
  String.raw`[帳账賬悵怅]{1,2}[ \t\u3000]?[號号碼码戶户]|戶號|户号|匯款(?:到|至)?|汇款(?:到|至)?|轉帳(?:到|至)?|转账(?:到|至)?|ATM|account(?:[ \t　]{0,2}(?:no|number))?`,
  'i',
);
const GROUPED_ACCOUNT_PATTERN = /(?<![A-Za-z0-9])(?<![A-Za-z0-9][-.])(?<!\d )\d{3}[- ](?:\d{4}[- ]\d{6}|\d{3}[- ]\d{7})(?![A-Za-z0-9])(?![-.][A-Za-z0-9])/g;
const NON_ACCOUNT_CONTEXT = /(?:料號|料号|零件|版本|版号|日期|序號|序号|產品|产品|商品|訂單|订单|型號|型号|part|ver|version|date|serial|sku|order|model|p\/n)[^\n]{0,8}$/i;
const PHONE_LABEL = /市話|市话|電話|电话|tel|phone/gi;
const ACCOUNT_LABEL = new RegExp(ACCOUNT_CONTEXT.source, 'gi');

function lastLabelEnd(prefix: string, pattern: RegExp): number {
  pattern.lastIndex = 0;
  let end = -1;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(prefix)) !== null) end = match.index + match[0].length;
  return end;
}

export function hasAccountLabel(text: string, start: number, end: number): boolean {
  if (!hasContext(text, start, end, ACCOUNT_CONTEXT, 14)) return false;
  const prefix = text.slice(Math.max(0, start - 14), start);
  return lastLabelEnd(prefix, ACCOUNT_LABEL) >= lastLabelEnd(prefix, PHONE_LABEL);
}

const TAX_PATTERN = new RegExp(`(?:統一編號|统一编号|統編|统编)${labelValueGap()}((?:[0-9OIl]${BOUNDED_SEPARATOR}){7}[0-9OIl])(?!${BOUNDED_SEPARATOR}[0-9OIl])`, 'gid');

/** A number printed above its expiry date: the first digits of the next line's MM/YY are not part of the number. */
function withoutDateTail(text: string, start: number, end: number): number {
  if (!/^[ \t]?\//.test(text.slice(end, end + 2))) return end;
  const newline = text.slice(start, end).lastIndexOf('\n');
  return newline > 0 ? text.slice(start, start + newline).trimEnd().length + start : end;
}

export function detectFinancialIdentifiers(text: string): Candidate[] {
  const found: Candidate[] = [];
  forEachCardToken(text, (start, matchedEnd) => {
    const end = withoutDateTail(text, start, matchedEnd);
    const value = text.slice(start, end);
    const digits = repairOcrDigits(compactCode(value));
    if (digits.length < CARD_DIGITS.min) return;
    const checksum = passesLuhn(digits);
    const labelled = hasContext(text, start, end, CARD_CONTEXT);
    const accountContextual = hasContext(text, start, end, ACCOUNT_CONTEXT, 14);
    if (accountContextual && !labelled) return;
    const window = lineWindow(text, start, end);
    const contextual = !isExcludedNumber(text, start, end)
      && (labelled || hasCardWords(window) || (isGroupedCardShape(value) && hasCardFaceEvidence(window)));
    if (!checksum && !contextual) return;
    found.push(candidate(
      'creditCard', start, end,
      checksum ? 0.99 : 0.82,
      checksum ? '付款卡格式且 Luhn 檢查碼正確' : '卡片字樣或標籤在附近，或分組卡號與有效期限／CVV 互相佐證；依遮蔽策略不要求 Luhn 通過',
      checksum ? 'checksum' : 'context',
    ));
  });

  for (const { start, end } of [...maskedCardTokens(text), ...looseNumberLines(text)]) {
    if (isExcludedNumber(text, start, end) || hasContext(text, start, end, ACCOUNT_CONTEXT, 14)) continue;
    const window = lineWindow(text, start, end);
    if (!hasCardWords(window) && !hasCardFaceEvidence(window)) continue;
    found.push(candidate('creditCard', start, end, 0.78, '部分數字被遮蔽或被藝術字體誤讀的卡號外形，卡片字樣或有效期限在附近；不要求 Luhn 通過', 'context'));
  }

  forEachBoundedToken(text, ACCOUNT_PATTERN, 64, { preceding: /\d/ }, (start, end, match) => {
    const digits = digitsOnly(match[0]);
    const accountContextual = hasAccountLabel(text, start, end);
    if (/^09\d{8}$/.test(digits)) return;
    if (/^0[2-8]\d{7,8}$/.test(digits) && !accountContextual) return;
    if (!accountContextual) return;
    found.push(candidate('bankAccount', start, end, 0.78, '銀行或轉帳上下文中的 10–16 碼帳號', 'context'));
  });

  forEachMatch(text, GROUPED_ACCOUNT_PATTERN, (match) => {
    const start = match.index;
    const end = start + match[0].length;
    if (hasAccountLabel(text, start, end)) return;
    if (!isTaiwanBankCode(match[0].slice(0, 3))) return;
    if (NON_ACCOUNT_CONTEXT.test(text.slice(Math.max(0, start - 16), start))) return;
    found.push(candidate('bankAccount', start, end, 0.7, '台灣銀行代號加四六或三七分組的帳號外形；無帳號標籤，低信心', 'loose'));
  });

  forEachCapture(text, TAX_PATTERN, 40, (captured, start, end) => {
    const checksum = isValidTaxId(repairOcrDigits(compactCode(captured)));
    found.push(candidate(
      'taxId', start, end, checksum ? 0.99 : 0.8,
      checksum ? '統一編號標籤且檢查碼正確' : '統一編號標籤存在；依遮蔽策略不要求檢查碼通過',
      checksum ? 'checksum' : 'context',
    ));
  });
  return found;
}
