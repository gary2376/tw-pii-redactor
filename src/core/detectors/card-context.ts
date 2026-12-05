import { repairOcrDigits } from './utils.ts';
import { passesLuhn } from './validators.ts';

/** Lines above and below a value that still count as the same card surface. */
export const CARD_CONTEXT_LINES = 3;
const CONTEXT_CHARACTER_CAP = 300;
/** How far back and forward a label or a blocking word may sit from the value it governs. */
const LABEL_REACH_BEFORE = 30;
const LABEL_REACH_AFTER = 12;

const CARD_WORD = /\b(?:master[ \t]?card|visa|jcb|union[ \t]?pay|amex|american[ \t]express|diners)\b|(?:credit|debit)[ \t]?card|銀聯|银联|信用卡|金融卡|簽帳卡|签帐卡|提款卡|持卡人|卡[號号]|\brupay\b/i;
/** Words printed on the card face and nowhere else; OCR often breaks them into pieces, so they are matched on the letters alone. */
const FACE_WORD = /CARDHOLDER|VALIDDATES|VALIDTHRU|VALIDTHROUGH|VALIDFROM|GOODTHRU|MONTHYEAR/;
/** A validity line OCR garbled around THRU or THROUGH (`U7/UETHRUU7/UT`): short, with a digit, so a sentence that merely contains the letters does not count. */
const GARBLED_VALIDITY_LINE_MAX = 30;
const GARBLED_THRU = /THRU|THROUGH/;
/** The two-part caption above a card's signature panel, each part possibly misread by OCR. */
const SIGNATURE_PANEL_CAPTION = /AUTHORI[SZ]EDSIGNAT.*VALIDUNLES|VALIDUNLES.*SIGNED/;
const EXPIRY_LABEL = /\b(?:valid|thru|through|exp|expiry|expires?)\b|有效期限|有效日期|有效期/i;
/** Number contexts that are not payment cards: orders, invoices, transactions, logistics, members, models, vouchers. */
const NOT_A_CARD_CONTEXT = /訂單|订单|發票|发票|交易序號|交易序号|序號|序号|物流|單號|单号|會員|会员|型號|型号|憑證|凭证|流水號|流水号|order|invoice|tracking|member|serial|transaction/i;
/** Date contexts that are not a card validity: versions, scores, billing, payment, promotions. */
const NOT_AN_EXPIRY_CONTEXT = /版本|version|\bver\b|分數|分数|score|帳單|账单|繳款|缴款|付款|活動|活动|優惠|优惠|促銷|促销|期間|期间|截止|bill/i;
const GROUP_SEPARATOR = /[ \t-]/;
const CARD_GROUP = /^[0-9XxOoIl*]{3,7}$/;
const MIN_CARD_GROUPS = 3;
const MAX_CARD_GROUPS = 5;
/** Three to five digit groups: a card number, or the part of an embossed one that OCR read; X, x and * stand for digits the source hid. */
const GROUPED_RUN = /(?<![+A-Za-z0-9])[0-9OoIlXx*]{3,7}(?:[ -][0-9OoIlXx*]{3,7}){2,4}(?![A-Za-z0-9])/g;
/** One unbroken token of 13 to 19 characters in which some digits are hidden: `6078XX0123456789`. */
const MASKED_TOKEN = /(?<![A-Za-z0-9])[0-9Xx*][0-9Xx*]{11,17}[0-9Xx*](?![A-Za-z0-9])/g;
const HIDDEN_DIGIT = /[Xx*]/g;
const MAX_HIDDEN_DIGITS = 8;
/** A line that is nothing but a number printed in a stylised font: OCR reads some digits as these letters. */
const LOOSE_NUMBER_LINE = /^[ \t]*([0-9OoIlLSBGZUJXx*][0-9OoIlLSBGZUJXx*\t -]{11,28})[ \t]*$/;
const LOOSE_DIGIT = /[0-9Xx*]/g;
const LOOSE_MIN_DIGIT_SHARE = 0.6;
const LONG_RUN = /(?<![A-Za-z0-9])\d{15,19}(?![A-Za-z0-9])/g;
const MIN_READ_DIGITS = 9;
/** A number that hides most of its digits keeps eight of them (`4111 XXXX XXXX 1111`); that is enough only when card evidence sits beside it. */
const MIN_READ_DIGITS_WITH_EVIDENCE = 8;

const MONTH = '(?:0[1-9]|1[0-2])';
const YEAR = String.raw`(?:\d{4}|\d{2}|[Xx]{2})`;
const SLASH = String.raw`[ \t]?/[ \t]?`;
/** MM/YY, MM/YYYY and MM/YY-MM/YY, never inside a longer date. */
export const EXPIRY_PATTERN = new RegExp(String.raw`(?<![0-9/.])${MONTH}${SLASH}${YEAR}(?:[ \t]?[-~][ \t]?${MONTH}${SLASH}${YEAR})?(?![0-9/])`, 'g');
/** The value of a security-code label: 3 or 4 characters that OCR may have read O for 0, I or l for 1; one must be a real digit. */
export const CODE_VALUE = String.raw`(?=[0-9OIl]*[0-9])[0-9OIl]{3,4}(?![0-9OIl])`;
const CVV_WITH_VALUE = new RegExp(String.raw`(?<![A-Za-z])(?:CVV2?|CVC2?)(?![A-Za-z])[ \t]{0,2}[:：]?[ \t]{0,2}${CODE_VALUE}`, 'i');

export interface Range {
  start: number;
  end: number;
}

const lettersOf = (text: string): string => text.replace(/[^A-Za-z]/g, '').toUpperCase();

export const hasCardWords = (text: string): boolean => CARD_WORD.test(text) || FACE_WORD.test(lettersOf(text));
export const hasFaceWords = (text: string): boolean => FACE_WORD.test(lettersOf(text));
export const hasExpiryLabel = (text: string): boolean => EXPIRY_LABEL.test(text);
export const hasCvvWithValue = (text: string): boolean => CVV_WITH_VALUE.test(text);

/** Three to five groups of 3 to 7 digits holding 13 to 19 in all: 4-4-4-4, 4-6-5, or the 6-7-5 grouping some cards print. */
export function isGroupedCardShape(value: string): boolean {
  const groups = repairOcrDigits(value).split(GROUP_SEPARATOR).filter((group) => group.length > 0);
  if (groups.length < MIN_CARD_GROUPS || groups.length > MAX_CARD_GROUPS || !groups.every((group) => CARD_GROUP.test(group))) return false;
  const digits = groups.reduce((sum, group) => sum + group.length, 0);
  return digits >= 13 && digits <= 19;
}

const around = (text: string, start: number, end: number): string =>
  `${text.slice(Math.max(0, start - LABEL_REACH_BEFORE), start)} ${text.slice(end, end + LABEL_REACH_AFTER)}`;

/** An order, invoice, transaction, logistics, member or model label right before or after the number. */
export const isExcludedNumber = (text: string, start: number, end: number): boolean => NOT_A_CARD_CONTEXT.test(around(text, start, end));

export const isBlockedExpiry = (text: string, start: number, end: number): boolean => NOT_AN_EXPIRY_CONTEXT.test(around(text, start, end));

/** The text from `lines` lines above `start` to `lines` lines below `end`, capped in characters. */
export function lineWindow(text: string, start: number, end: number, lines = CARD_CONTEXT_LINES): string {
  const low = Math.max(0, start - CONTEXT_CHARACTER_CAP);
  const window = text.slice(low, Math.min(text.length, end + CONTEXT_CHARACTER_CAP));
  let from = start - low;
  for (let step = 0; step <= lines; step += 1) {
    const newline = from > 0 ? window.lastIndexOf('\n', from - 1) : -1;
    if (newline < 0) {
      from = 0;
      break;
    }
    from = newline;
  }
  let to = end - low;
  for (let step = 0; step <= lines; step += 1) {
    const newline = window.indexOf('\n', to);
    if (newline < 0) {
      to = window.length;
      break;
    }
    to = newline + 1;
  }
  return window.slice(from, to);
}

/** Nine read digits stand alone; eight need a card word or card-face evidence in the lines around the number. */
function enoughReadDigits(text: string, start: number, end: number, read: number): boolean {
  if (read >= MIN_READ_DIGITS) return true;
  if (read < MIN_READ_DIGITS_WITH_EVIDENCE) return false;
  const window = lineWindow(text, start, end);
  return hasCardWords(window) || hasCardFaceEvidence(window);
}

/**
 * Card-number-shaped tokens, whole or as the groups OCR managed to read, that no order, invoice or member
 * label claims. Phone shapes do not count.
 */
export function cardNumberRuns(text: string): Range[] {
  const runs: Range[] = [];
  for (const match of text.matchAll(LONG_RUN)) if (!match[0].startsWith('0')) runs.push({ start: match.index, end: match.index + match[0].length });
  for (const match of text.matchAll(GROUPED_RUN)) {
    const digits = repairOcrDigits(match[0].replace(/[ -]/g, '')).replace(HIDDEN_DIGIT, '0');
    const read = match[0].match(/\d/g)?.length ?? 0;
    if (/^[1-9]\d{10,18}$/.test(digits) && enoughReadDigits(text, match.index, match.index + match[0].length, read)) runs.push({ start: match.index, end: match.index + match[0].length });
  }
  runs.push(...maskedCardTokens(text), ...looseNumberLines(text));
  return runs.filter((run) => !isExcludedNumber(text, run.start, run.end));
}

/** Unbroken 13 to 19 character tokens with one to eight hidden digits and at least nine read ones, or eight beside card evidence: the part a card hides still leaves the issuer digits and the tail. */
export function maskedCardTokens(text: string): Range[] {
  return [...text.matchAll(MASKED_TOKEN)].flatMap((match) => {
    const hidden = match[0].match(HIDDEN_DIGIT)?.length ?? 0;
    const valid = hidden > 0 && hidden <= MAX_HIDDEN_DIGITS && !match[0].startsWith('0') && enoughReadDigits(text, match.index, match.index + match[0].length, match[0].length - hidden);
    return valid ? [{ start: match.index, end: match.index + match[0].length }] : [];
  });
}

/**
 * Lines holding only a card-length number whose digits OCR partly read as letters (`3712345L78J5UUL`). At least
 * 60% of the characters must be digits or hidden-digit marks and at least nine must be real digits, or eight beside card evidence.
 */
export function looseNumberLines(text: string): Range[] {
  const runs: Range[] = [];
  let offset = 0;
  for (const line of text.split('\n')) {
    const match = LOOSE_NUMBER_LINE.exec(line);
    const body = match?.[1];
    if (body) {
      const compact = body.replace(/[ \t-]/g, '');
      const digitLike = compact.match(LOOSE_DIGIT)?.length ?? 0;
      const real = compact.match(/\d/g)?.length ?? 0;
      if (/[A-Za-z*]/.test(compact) && compact.length >= 13 && compact.length <= 19 && digitLike >= compact.length * LOOSE_MIN_DIGIT_SHARE) {
        const start = offset + line.indexOf(body);
        const end = start + body.trimEnd().length;
        if (enoughReadDigits(text, start, end, real)) runs.push({ start, end });
      }
    }
    offset += line.length + 1;
  }
  return runs;
}

/** Validity dates that no version, score, billing, payment or promotion word claims. */
export function expiryRuns(text: string): Range[] {
  return [...text.matchAll(EXPIRY_PATTERN)]
    .map((match) => ({ start: match.index, end: match.index + match[0].length }))
    .filter((run) => !isBlockedExpiry(text, run.start, run.end));
}

/** Card-face evidence in a window besides the number itself: an expiry date, a CVV with its value, or a face-only word. */
export const hasCardFaceEvidence = (window: string): boolean =>
  hasFaceWords(window) || hasCvvWithValue(window) || hasGarbledValidity(window) || expiryRuns(window).length > 0;

/** A short line with a digit whose letters hold THRU or THROUGH. */
export const hasGarbledValidity = (window: string): boolean =>
  window.split('\n').some((line) => line.length <= GARBLED_VALIDITY_LINE_MAX && /[0-9]/.test(line) && GARBLED_THRU.test(lettersOf(line)));

/** The index of the line that ends each signature-panel caption, whether the card prints it on one line or two. */
export function signaturePanelCaptionEnds(lines: readonly string[]): number[] {
  return lines.flatMap((line, at) => {
    if (SIGNATURE_PANEL_CAPTION.test(lettersOf(line))) return [at];
    const next = lines[at + 1];
    return next !== undefined && SIGNATURE_PANEL_CAPTION.test(lettersOf(`${line}${next}`)) ? [at + 1] : [];
  });
}

export const hasSignaturePanelCaption = (text: string): boolean => signaturePanelCaptionEnds(text.split('\n')).length > 0;

export interface LineSpan {
  line: number;
  start: number;
  end: number;
}

const TRAILING_CODE = new RegExp(String.raw`(?<![0-9OIl])(${CODE_VALUE})[ \t]*$`, 'd');
const LINES_BELOW_CAPTION = 2;

/** The 3 or 4 digits that end the caption's own line or either of the two lines below it: where a card back prints its security code. */
export function signatureCodeSpans(lines: readonly string[]): LineSpan[] {
  const spans = new Map<string, LineSpan>();
  for (const at of signaturePanelCaptionEnds(lines)) {
    for (let line = at; line <= Math.min(lines.length - 1, at + LINES_BELOW_CAPTION); line += 1) {
      const range = TRAILING_CODE.exec(lines[line] ?? '')?.indices?.[1];
      if (range) spans.set(`${line}:${range[0]}`, { line, start: range[0], end: range[1] });
    }
  }
  return [...spans.values()];
}

/** Words only a card back prints: a security-code label, a magnetic stripe, a CVV. */
const CARD_BACK_WORDS = /\b(?:cvv2?|cvc2?|cid)\b|security[ \t]?code|magnetic[ \t]?strip|磁條|磁条|安全[碼码]/i;
/** OCR often splits the three or four code digits by a space (`34 56`), so a split tail also shows the code is there, though it is not masked. */
const SPLIT_CODE_TAIL = /(?<![0-9])\d{1,2}[ \t]\d{1,2}[ \t]*$/;

/** A signature caption is a card back only with a second clue: a brand, back-of-card wording, or the code printed beside the panel. */
export const hasCardBackClue = (lines: readonly string[]): boolean => {
  const text = lines.join('\n');
  if (BRAND.test(text) || CARD_BACK_WORDS.test(text) || signatureCodeSpans(lines).length > 0) return true;
  return signaturePanelCaptionEnds(lines).some((at) => lines.slice(at, at + LINES_BELOW_CAPTION + 1).some((line) => SPLIT_CODE_TAIL.test(line)));
};

/** Receipts, invoices, orders, cheques and transfer slips (words that name the slip itself, not a card page's transfer entry) also print numbers, dates and signature lines; a page that names itself one needs card-only evidence. */
const RECEIPT_PAGE = /收據|收据|發票|发票|訂單|订单|支票|轉帳明細|转账明细|轉帳成功|转账成功|交易明細|交易明细|轉入帳號|转入账号|轉出帳號|转出账号|匯款單|汇款单|\b(?:receipts?|invoices?|cheques?|orders?)\b|\bcheck[ \t]?(?:no|number)\b/i;
export const hasReceiptWords = (text: string): boolean => RECEIPT_PAGE.test(text);

/** Transfer slips print the same fields, but a card page also offers a transfer, so these words only veto when no card number stands beside a brand word and an expiry. */
const TRANSFER_PAGE = /轉帳|转账|匯款|汇款|\b(?:transfers?|remittances?)\b/i;
export const hasTransferWords = (text: string): boolean => TRANSFER_PAGE.test(text);

/** A Luhn-valid card number with a card brand word (a bank name alone is not card evidence) and an expiry date in the lines around it: a card page, whatever else it offers. */
export function hasCardNumberWithBrandAndExpiry(text: string): boolean {
  return cardNumberRuns(text).some(({ start, end }) => {
    const digits = repairOcrDigits(text.slice(start, end).replace(/[ -]/g, ''));
    const window = lineWindow(text, start, end);
    return passesLuhn(digits) && BRAND.test(window) && expiryRuns(window).length > 0;
  });
}

/** Card-face evidence a receipt cannot explain: a word only a card face prints, or a CVV with its value. A bare expiry date is not. */
export const hasStrongCardFaceEvidence = (window: string): boolean => hasFaceWords(window) || hasCvvWithValue(window) || hasGarbledValidity(window);

const BRAND = /\b(?:visa|master[ \t]?card|maestro|jcb|union[ \t]?pay|amex|american[ \t]express|diners)\b|銀聯|银联/i;
/** A named bank: a name written together with BANK, or a name before 銀行. Bare BANK, DEBIT and CREDIT are on every statement and signature. */
const NAMED_BANK = /[A-Za-z]{3,}bank\b|[\p{Script=Han}]{2,}[銀银][行]/iu;
/** Captions and verbs of a payment or checkout form, which also print a brand, a name and a date without being a card. */
const CHECKOUT_WORDS = /cardholder[ \t]?name|name[ \t]?on[ \t]?card|expiry|\bcvv\b|\bpay(?:ment)?\b|checkout|billing|付款|結帳|结账/i;
const NAME_PREFIX = /^(?:MR|MRS|MS|MISS)\.?[ \t]+/;
const NAME_SHAPE = /^[A-Z][A-Z'.-]*(?:[ \t/]+[A-Z][A-Z'.-]*){1,3}$/;
const BRAND_WORDS = /\b(?:visa|master[ \t]?card|maestro|jcb|union[ \t]?pay|amex|diners)\b/gi;
/** Words a card or a statement prints in capitals that are not a person: product tiers, brands and headings. */
const NOT_A_NAME_WORD = /^(?:VALID|THRU|THROUGH|DEBIT|CREDIT|BANK|CARD|CARDHOLDER|MEMBER|SINCE|PLATINUM|GOLD|CLASSIC|STANDARD|SIGNATURE|PREMIER|INTERNATIONAL|ELECTRON|PLUS|WORLD|VISA|MASTERCARD|MAESTRO|JCB|AMEX|EXPRESS|AMERICAN|DINERS|UNIONPAY|BUSINESS|REWARDS|PREPAID|CASH|PAYMENT|STATEMENT|TOTAL|ACCOUNT|BALANCE|DATE|DESCRIPTION|DEPOSITS?|WITHDRAWALS?|ONLINE|ORDER|INVOICE|RECEIPT|THANK|YOU)$/;
const MIN_NAME_LETTERS = 5;
/** After MR, MRS or MS one capitalised word is enough: OCR often drops the given name from a long embossed line. */
const SINGLE_NAME_WORD = /^[A-Z][A-Z'.-]{3,}$/;
const DIGIT_GROUP_LINE = /^[ \t]*\d{4}(?:[ \t-]+\d{2,4}){2,4}[ \t]*$/;
const MIN_GROUP_LINE_DIGITS = 12;

export const hasCardBrandEvidence = (text: string): boolean => BRAND.test(text) || NAMED_BANK.test(text);
export const hasCheckoutWords = (text: string): boolean => CHECKOUT_WORDS.test(text);

/** A line that is only a person's name in capitals, optionally after MR, MRS, MS or MISS: what a card face embosses under the number. */
export function isCardholderNameLine(line: string): boolean {
  const unbranded = line.replace(BRAND_WORDS, ' ').trim();
  const prefixed = NAME_PREFIX.test(unbranded);
  const name = unbranded.replace(NAME_PREFIX, '');
  const shaped = NAME_SHAPE.test(name) || (prefixed && SINGLE_NAME_WORD.test(name));
  if (!shaped || name.replace(/[^A-Z]/g, '').length < MIN_NAME_LETTERS) return false;
  return !name.split(/[ \t/]+/).some((word) => NOT_A_NAME_WORD.test(word.replace(/[^A-Z]/g, '')));
}

/** Three or more digit groups holding at least 12 digits: not a year and a number, not a date. */
export const isDigitGroupLine = (line: string): boolean => DIGIT_GROUP_LINE.test(line) && (line.match(/\d/g)?.length ?? 0) >= MIN_GROUP_LINE_DIGITS;

/** A line a card face prints for its validity: a validity label, or an MM/YY date that is the whole line. */
export const isExpiryLine = (line: string): boolean =>
  hasFaceWords(line) || hasExpiryLabel(line) || expiryRuns(line).some((run) => run.end - run.start === line.trim().length);
