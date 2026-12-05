import type { Candidate } from './types.ts';
import { candidate, forEachMatch } from './utils.ts';

const LINE_LENGTH = 44;
const MERGED_LENGTH = 2 * LINE_LENGTH;
const MIN_PIECE = 6;
const MAX_PIECES = 8;
const MAX_ECHO_SOURCES = 4;
const MIN_ECHO_LENGTH = 6;
const PIECE = new RegExp(`(?<![A-Z0-9<])[A-Z0-9<]{${MIN_PIECE},${MERGED_LENGTH}}(?![A-Z0-9<])`, 'g');
const PIECE_GAP = /^[ \t　]{0,2}\r?\n?[ \t　]{0,2}$/;

/** OCR reads the O of an all-digit field as 0 and the other way round, so O is accepted where a digit belongs and 0 where a country letter does. */
const DIGIT = '[0-9O]';
const LINE_ONE = /^P[A-Z<][A-Z<0]{3}[A-Z0-9<]{39}$/;
const FILLER_RUN = /[<KC]{3}/;
const LINE_TWO = new RegExp(`^[A-Z0-9<]{9}${DIGIT}[A-Z<0]{3}${DIGIT}{6}${DIGIT}[MFX<]${DIGIT}{6}${DIGIT}[A-Z0-9<]{14}[0-9O<]${DIGIT}$`);

interface Piece {
  start: number;
  end: number;
  value: string;
}

const isLineOne = (line: string): boolean => LINE_ONE.test(line) && FILLER_RUN.test(line.slice(5));
const isLineTwo = (line: string): boolean => LINE_TWO.test(line);

function pieces(text: string): Piece[] {
  const found: Piece[] = [];
  forEachMatch(text, PIECE, (match) => found.push({ start: match.index, end: match.index + match[0].length, value: match[0] }));
  return found;
}

/**
 * OCR may return a TD3 line whole, merged with its neighbour, or cut anywhere. Consecutive
 * capital-and-filler pieces separated by at most a line break are joined and tested at 44
 * characters (one line) and at 88 (both lines in one run).
 */
function shapedLines(text: string): Array<{ start: number; end: number; second: boolean; value: string }> {
  const all = pieces(text);
  const found: Array<{ start: number; end: number; second: boolean; value: string }> = [];
  for (let first = 0; first < all.length; first += 1) {
    let joined = '';
    for (let last = first; last < Math.min(all.length, first + MAX_PIECES); last += 1) {
      const piece = all[last];
      const previous = all[last - 1];
      if (!piece || (last > first && previous && !PIECE_GAP.test(text.slice(previous.end, piece.start)))) break;
      joined += piece.value;
      if (joined.length > MERGED_LENGTH) break;
      const start = all[first]?.start ?? piece.start;
      if (joined.length === LINE_LENGTH && (isLineOne(joined) || isLineTwo(joined))) {
        found.push({ start, end: piece.end, second: isLineTwo(joined), value: joined });
        break;
      }
      if (joined.length === MERGED_LENGTH && isLineOne(joined.slice(0, LINE_LENGTH)) && isLineTwo(joined.slice(LINE_LENGTH))) {
        found.push({ start, end: piece.end, second: true, value: joined.slice(LINE_LENGTH) });
      }
    }
  }
  return found;
}

const SUBSCRIPT_ZERO = 0x2080;

/** The data page prints these fields in stylised fonts that OCR reads as o for 0, l for I or 1, and a subscript digit. */
function spellEchoCharacter(char: string): string {
  if (char === '0' || char === 'O') return '[0Oo]';
  if (char === '1' || char === 'I') return '[1Il|]';
  return /^[2-9]$/.test(char) ? `[${char}${String.fromCharCode(SUBSCRIPT_ZERO + Number(char))}]` : char;
}

function echoPattern(field: string): RegExp | undefined {
  const stripped = field.replace(/<+$/, '');
  const variants = [...new Set([stripped, stripped.replace(/[KC]+$/, '')])].filter((value) => value.length >= MIN_ECHO_LENGTH);
  if (variants.length === 0) return undefined;
  const spell = (value: string): string => [...value].map(spellEchoCharacter).join('[ /.-]?');
  return new RegExp(`(?<![A-Z0-9<])(?:${variants.sort((a, b) => b.length - a.length).map(spell).join('|')})(?![A-Z0-9<])`, 'gi');
}

/**
 * Detects TD3 passport MRZ lines by their fixed shape, without a label, and returns the visible
 * copies of the document number and personal number that the second line carries. Those are the
 * same identifiers printed in the data page, where OCR labels are often too garbled to match.
 */
export function detectMrzLines(text: string): Candidate[] {
  const lines = shapedLines(text);
  const found = lines.map((line) => candidate('passportMrz', line.start, line.end, 0.98, '護照 MRZ 固定格式', 'context'));
  lines.filter((line) => line.second).slice(0, MAX_ECHO_SOURCES).forEach((line) => {
    for (const field of [line.value.slice(0, 9), line.value.slice(28, 42)]) {
      const pattern = echoPattern(field);
      if (!pattern) continue;
      forEachMatch(text, pattern, (match) => {
        found.push(candidate('passportNumber', match.index, match.index + match[0].length, 0.9, '護照 MRZ 第二行帶出的號碼在資料頁的另一份', 'context'));
      });
    }
  });
  return found;
}

const FUZZY_TOKEN = /(?<![A-Z0-9<>])[A-Z0-9<>]{36,48}(?![A-Z0-9<>])/g;
const FUZZY_FILLER_RUN = /[<>]{2,}/;
const DOCUMENT_NUMBER_LENGTH = 9;
const ECHO_MIN_DIGITS = 6;
const FIRST_LINE_START = /^P[<>]/;
const SECOND_LINE_MIN_DIGITS = 12;
const SECOND_LINE_MIN_LETTERS = 4;
const FIRST_LINE_MIN_LETTERS = 8;
const FIRST_LINE_MIN_FILLER = 6;
/** A first line: type letter, type or filler, three-letter country code, surname, one double filler, given names, then only filler. A template repeating its words fails at the second double filler. */
const FIRST_LINE_FIELDS = /^[PIAC][A-Z<>][A-Z]{3}[A-Z]+(?:<[A-Z]+)*[<>]{2}[A-Z]+(?:<[A-Z]+)*[<>]*$/;
/** A title lets a second line show only one date beside its sex letter, such as when OCR lost the expiry. */
const ONE_DATE_FIELD = /([0-9]{6})[0-9]?[MFX]/;
const LINE_LENGTH_LIMIT = 44;
/** Birth date and its check digit, the sex letter, expiry date and its check digit, each date possibly missing its check digit. */
const DATE_FIELDS = /([0-9]{6})[0-9]?[MFX<]([0-9]{6})/;
const COUNTRY_CODE = /^[A-Z]{3}$/;
const CHECKED_FIELDS: ReadonlyArray<readonly [number, number]> = [[0, 9], [13, 19], [21, 27]];
const CHECK_WEIGHTS = [7, 3, 1];

const countOf = (value: string, pattern: RegExp): number => value.match(pattern)?.length ?? 0;

const plausibleDate = (yymmdd: string): boolean => {
  const month = Number(yymmdd.slice(2, 4));
  const day = Number(yymmdd.slice(4, 6));
  return month >= 1 && month <= 12 && day >= 1 && day <= 31;
};

const characterValue = (char: string): number => (char === '<' ? 0 : /[0-9]/.test(char) ? Number(char) : char.charCodeAt(0) - 55);

/** A check digit counts only on a field that also has its neighbours' shape: a country code after the document number, a plausible date for the two date fields. */
function checkDigitHolds(token: string, [from, check]: readonly [number, number]): boolean {
  const digit = token[check];
  if (digit === undefined || !/[0-9]/.test(digit)) return false;
  if (from === 0 ? !COUNTRY_CODE.test(token.slice(check + 1, check + 4)) : !plausibleDate(token.slice(from, check).replace(/O/g, '0'))) return false;
  const sum = [...token.slice(from, check)].reduce((total, char, index) => total + characterValue(char) * (CHECK_WEIGHTS[index % 3] ?? 0), 0);
  return sum % 10 === Number(digit);
}

const hasFirstLineFields = (token: string): boolean => FIRST_LINE_FIELDS.test(token);

/**
 * A second line shows its field layout: two plausible dates around a sex letter, or one check digit that validates
 * on a field with its country code or a plausible date. With `relaxed` (a title is on the page) one plausible date
 * beside a sex letter is enough; the field layout is never waived.
 */
function hasSecondLineFields(token: string, relaxed: boolean): boolean {
  const fillers = token.replace(/>/g, '<');
  const digits = fillers.replace(/O/g, '0');
  const dates = DATE_FIELDS.exec(digits);
  if ((dates !== null && plausibleDate(dates[1] ?? '') && plausibleDate(dates[2] ?? '')) || CHECKED_FIELDS.some((field) => checkDigitHolds(fillers, field))) return true;
  return relaxed && plausibleDate(ONE_DATE_FIELD.exec(digits)?.[1] ?? '');
}

/** A long run of capitals, digits and filler is an MRZ line only with a first-line or second-line structure; a run past one line is tested as two. */
export function hasMrzStructure(token: string, relaxed: boolean): boolean {
  const lines = token.length > LINE_LENGTH_LIMIT + 4 ? [token.slice(0, LINE_LENGTH_LIMIT), token.slice(LINE_LENGTH_LIMIT)] : [token];
  return lines.some((line) => hasFirstLineFields(line) || hasSecondLineFields(line, relaxed));
}

/**
 * A photographed or tilted page loses characters and reads the filler as `>`, so the strict 44-character
 * shape and its check digits fail. A token of 36 to 48 capitals, digits and filler is still an MRZ line when
 * its first line keeps the type, country code and surname<<given structure with only filler after it, or its
 * second line keeps two plausible dates or one valid check digit. `relaxed()` (a passport or resident-card
 * title on the page) lets a second line show one date and a sex letter instead; it never waives the structure.
 */
export function detectFuzzyMrzLines(text: string, relaxed: () => boolean = () => false): Candidate[] {
  const found: Candidate[] = [];
  const searchedEchoes = new Set<string>();
  let relaxedKnown: boolean | undefined;
  const looseAllowed = (): boolean => (relaxedKnown ??= relaxed());
  forEachMatch(text, FUZZY_TOKEN, (match) => {
    const token = match[0];
    if (!FUZZY_FILLER_RUN.test(token)) return;
    const letters = countOf(token, /[A-Z]/g);
    const digitHeavy = countOf(token, /[0-9]/g) >= SECOND_LINE_MIN_DIGITS && letters >= SECOND_LINE_MIN_LETTERS;
    const fillerHeavy = FIRST_LINE_START.test(token) && letters >= FIRST_LINE_MIN_LETTERS && countOf(token, /[<>]/g) >= FIRST_LINE_MIN_FILLER;
    const secondLine = digitHeavy && hasSecondLineFields(token, looseAllowed());
    const firstLine = fillerHeavy && hasFirstLineFields(token);
    if (secondLine || firstLine) found.push(candidate('passportMrz', match.index, match.index + token.length, 0.9, '護照 MRZ 行（字元缺漏或填充符被讀錯，檢查碼不符）', 'context'));
    const documentNumber = token.slice(0, DOCUMENT_NUMBER_LENGTH);
    const pattern = secondLine && /^[A-Z0-9]{9}$/.test(documentNumber) && countOf(documentNumber, /[0-9]/g) >= ECHO_MIN_DIGITS ? echoPattern(documentNumber) : undefined;
    if (!pattern || searchedEchoes.has(pattern.source)) return;
    searchedEchoes.add(pattern.source);
    forEachMatch(text, pattern, (echo) => found.push(candidate('passportNumber', echo.index, echo.index + echo[0].length, 0.9, '護照 MRZ 第二行帶出的號碼在資料頁的另一份', 'context')));
  });
  return found;
}
