import type { Candidate } from './types.ts';
import { normalizeOcrChinese } from './normalize.ts';
import { detectPhones } from './phone.ts';
import { boundedLineStart, candidate, forEachMatch, hasBoundedSeparators, projectedRange, repairOcrDigits, splitLines, withoutWhitespace, type TextLine } from './utils.ts';

const HAN = '\\p{Script=Han}';
const CITY_OR_COUNTY = '(?:臺北市|台北市|新北市|桃園市|臺中市|台中市|臺南市|台南市|高雄市|基隆市|新竹市|嘉義市|新竹縣|苗栗縣|彰化縣|南投縣|雲林縣|嘉義縣|屏東縣|宜蘭縣|花蓮縣|臺東縣|台東縣|澎湖縣|金門縣|連江縣)';
const NUM = '[0-9〇零一二三四五六七八九十百]';
const ROAD_UNITS = `(?:${NUM}{1,6}段)?(?:${NUM}{1,6}巷)?(?:${NUM}{1,6}弄)?`;
/** A building word may sit between the alley and the house number once OCR wraps the line; only after 巷 or 弄. */
const BUILDING_GAP = `(?:(?<=[巷弄])[${HAN}]{1,6})?`;
const HOUSE_AND_FLOOR = `${NUM}{1,6}(?:之${NUM}{1,3})?號(?:之\\d+)?(?:${NUM}{1,3}樓)?(?:之\\d+)?`;
const ROAD_TAIL = `${ROAD_UNITS}${BUILDING_GAP}${HOUSE_AND_FLOOR}`;
const ADDRESS_PATTERN = new RegExp(
  `(?:${CITY_OR_COUNTY}[${HAN}]{1,4}[區鄉鎮市]|[${HAN}]{1,4}[區鄉鎮])(?:[${HAN}]{1,5}[村里])?[${HAN}0-9]{0,12}?(?:路|街|大道)${ROAD_TAIL}`,
  'gu',
);
/** A road and house number with no city in front, as a chat bubble or an order page prints it; 公路 and 鐵路 name roads, not streets. */
const STREET_ONLY_PATTERN = new RegExp(`[${HAN}]{2,5}(?<![公鐵])(?:路|街|大道)${ROAD_TAIL}`, 'gu');
const POSTAL_AND_PLACE_LINE = new RegExp(`^[ \\t]*\\r?\\n[ \\t]*(?:\\d{3}(?:\\d{2,3})?[ ]{0,2})?${CITY_OR_COUNTY}[${HAN}]{1,4}[區鄉鎮市][ \\t]*(?=\\r?\\n|$)`, 'u');
const LEADING_POSTAL_AND_PLACES = new RegExp(`(?:(?<![0-9])\\d{3}(?:\\d{2,3})?[ ]{0,2})?(?:[${HAN}]{2,3}[市縣][,、][ ]{0,2}[${HAN}]{1,4}[區鄉鎮市][,、][ ]{0,2})?$`, 'u');
const LEADING_PLACES_ONLY = new RegExp(`(?:[${HAN}]{2,3}[市縣][,、][ ]{0,2}[${HAN}]{1,4}[區鄉鎮市][,、][ ]{0,2})?$`, 'u');
const MAX_LEADING_CONTEXT = 40;

const titleOrUpper = (word: string): string => `(?:${word}|${word.toUpperCase()})`;
const wordAlternation = (words: readonly string[]): string => words.map(titleOrUpper).join('|');
const STREET_NAME_AND_SUFFIX = `[A-Z][A-Za-z'-]*[ ](?:${wordAlternation(['Road', 'Rd', 'Street', 'St', 'Avenue', 'Ave', 'Boulevard', 'Blvd'])})(?![A-Za-z])`;
const STREET_UNIT_AND_NUMBER = `(?:${wordAlternation(['Section', 'Sec', 'Lane', 'Ln', 'Alley', 'Aly'])})(?![A-Za-z])\\.?[ ]?\\d`;
const STREET_PATTERN = new RegExp(`(?<![A-Za-z])(?:${STREET_NAME_AND_SUFFIX}|${STREET_UNIT_AND_NUMBER})`);
const PLACE_SOURCE = `(?<![A-Za-z])(?:${wordAlternation(['District', 'Dist', 'City', 'County', 'Taipei', 'Taichung', 'Tainan', 'Kaohsiung', 'Taoyuan', 'Hsinchu'])}|${titleOrUpper('New')}[ ]${titleOrUpper('Taipei')})(?![A-Za-z])`;
const PLACE_PATTERN = new RegExp(PLACE_SOURCE);
const FLOOR_PATTERN = /(?<![A-Za-z0-9])(?:\d{1,3}F(?![A-Za-z])|\d{1,3}(?:st|nd|rd|th)[ ]Floor|Floor[ ]\d{1,3})/;
const HOUSE_NUMBER_PATTERN = /(?<![A-Za-z])(?:No|NO)\.?[ ]?\d{1,5}(?:-\d{1,3})?(?!\d)/g;
/** Room and floor words that open an address just before `No.`. */
const UNIT_PREFIX_PATTERN = /(?:(?:Rm|Room|Suite|Ste|Apt|Unit)\.?[ ]?[A-Za-z0-9-]{1,6},?[ ]{0,2})?(?:\d{1,3}F,?[ ]{0,2})?$/;
const UNIT_PREFIX_WINDOW = 30;
const ADDRESS_LABEL_PATTERN = /^[ \t\u3000]{0,3}(?:(?:Street|Mailing|Shipping|Billing|Home|Delivery)[ ])?Address(?:[ ]Line[ ]\d)?[ \t]{0,2}[:：]?[ \t]{0,2}/i;
const UNIT_NUMBER_PATTERN = new RegExp(`(?:${wordAlternation(['Section', 'Sec', 'Lane', 'Ln', 'Alley', 'Aly'])})(?![A-Za-z])\\.?[ ]?\\d{1,4}(?:-\\d{1,3})?`);
/** A Taiwan postal code is 3 digits or 3 plus 2 or 3 more; a following digit, separator and digit, or a leading `0` after a blank means a phone number instead. */
const POSTAL_CODE_SOURCE = String.raw`(?:[,.]?[ ]\d{3}(?:\d{2,3})?(?!\d|[ \t]?[-.][ \t]?\d|[ \t]0\d))?`;
/** Only the numbers an address is built from end it: a house number, floor, lane, alley or section number, or a postal code after a place. */
const ADDRESS_TOKEN_PATTERN = new RegExp(
  `(?:${STREET_NAME_AND_SUFFIX}|${UNIT_NUMBER_PATTERN.source}|${PLACE_SOURCE}${POSTAL_CODE_SOURCE}|(?<![A-Za-z0-9])(?:No|NO)\\.?[ ]?\\d{1,5}(?:-\\d{1,3})?(?!\\d)|${FLOOR_PATTERN.source})(?:\\.,|[.,])?`,
  'g',
);
const MAX_ADDRESS_CHARACTERS = 160;
const MAX_CONTINUATION_LINES = 3;
const CONTINUATION_LINE = /^[ \t\u3000]{0,2}[A-Za-z][A-Za-z0-9 ,.'-]{2,47}$/;
const PHONE_LABEL_LINE = /^[ \t\u3000]{0,2}(?:Phone|Tel|Telephone|Mobile|Cell|Fax)(?![A-Za-z])/i;

/** A wrapped address line, never a line that holds or labels a phone number. */
const isContinuation = (text: string): boolean => CONTINUATION_LINE.test(text) && !PHONE_LABEL_LINE.test(text) && detectPhones(text).length === 0;

/** An address cut at its last address-like token, so prose that follows it on the same line stays visible. */
function addressEnd(line: TextLine, from: number): number {
  let end = -1;
  forEachMatch(line.text.slice(from, from + MAX_ADDRESS_CHARACTERS), ADDRESS_TOKEN_PATTERN, (match) => {
    end = match.index + match[0].length;
  });
  return end < 0 ? -1 : from + end;
}

/** Without a label, a road word alone also fits product names and headlines, so it needs a place, floor or unit number, or the address must be the whole line. */
function looksLikeEnglishAddress(value: string, labelled: boolean, standalone: boolean): boolean {
  const street = STREET_PATTERN.test(value);
  const place = PLACE_PATTERN.test(value);
  const floor = FLOOR_PATTERN.test(value);
  if (labelled) return /\d/.test(value) && (street || place);
  return (street && (standalone || place || floor || UNIT_NUMBER_PATTERN.test(value))) || (floor && place);
}

/** Standalone prefixes end in the initial blanks or in the blanks after an optional label. */
function standaloneBounds(text: string): { leading: number; labelStart: number; labelEnd: number; trailing: number } {
  const leading = /^[ \t\u3000]*/.exec(text)![0].length;
  // The original label also allowed a label made entirely of ASCII spaces.
  const label = /^[A-Za-z ]{1,20}[:：][ \t\u3000]*/;
  const afterLeading = text.slice(leading);
  const match = label.exec(afterLeading) ?? (text[leading - 1] === ' ' ? /^[:：][ \t\u3000]*/.exec(afterLeading) : null);
  const labelStart = match ? leading + match[0].search(/[:：]/) + 1 : Infinity;
  const labelEnd = match ? leading + match[0].length : -1;
  let trailing = text.length;
  while (trailing > 0 && /[ \t\u3000.,]/.test(text[trailing - 1]!)) trailing -= 1;
  return { leading, labelStart, labelEnd, trailing };
}

/** A Taiwan address written in English: `No.` and a number with road words, or with a floor and a district or city; or the value of an Address label. */
function detectEnglishAddresses(text: string): Candidate[] {
  const found: Candidate[] = [];
  const lines = splitLines(text);
  const trimmedEnds = lines.map((line) => line.text.trimEnd().length);
  const emit = (index: number, from: number): void => {
    const line = lines[index];
    if (!line) return;
    let end = addressEnd(line, from);
    if (end < 0) return;
    let absoluteEnd = line.start + end;
    let tail = line.text.slice(from, end).endsWith(',') && end === trimmedEnds[index] ? line.text.slice(from, end) : undefined;
    for (let offset = 1; tail !== undefined && offset <= MAX_CONTINUATION_LINES; offset += 1) {
      const next = lines[index + offset];
      const nextText = next?.text.trimEnd() ?? '';
      if (!next || !isContinuation(next.text) || next.start + nextText.length - (line.start + from) > MAX_ADDRESS_CHARACTERS) break;
      absoluteEnd = next.start + nextText.length;
      tail = nextText.endsWith(',') ? nextText : undefined;
    }
    found.push(candidate('address', line.start + from, absoluteEnd, 0.75, '英文門牌 No.、路名與樓層／行政區，或地址標籤後的英文地址', 'context'));
  };
  lines.forEach((line, index) => {
    const label = ADDRESS_LABEL_PATTERN.exec(line.text);
    if (label) {
      const sameLine = line.text.slice(label[0].length);
      const valueLine = sameLine.trim() === '' ? lines[index + 1] : line;
      const valueFrom = valueLine === line ? label[0].length : (valueLine?.text.search(/\S/) ?? -1);
      if (valueLine && valueFrom >= 0) {
        const valueIndex = valueLine === line ? index : index + 1;
        if (looksLikeEnglishAddress(valueLine.text.slice(valueFrom, valueFrom + MAX_ADDRESS_CHARACTERS), true, false)) emit(valueIndex, valueFrom);
      }
    }
    const bounds = standaloneBounds(line.text);
    forEachMatch(line.text, HOUSE_NUMBER_PATTERN, (match) => {
      const before = line.text.slice(Math.max(0, match.index - UNIT_PREFIX_WINDOW), match.index);
      const from = match.index - (UNIT_PREFIX_PATTERN.exec(before)?.[0].length ?? 0);
      const value = line.text.slice(from, from + MAX_ADDRESS_CHARACTERS);
      const standalone = (from <= bounds.leading || (from >= bounds.labelStart && from <= bounds.labelEnd))
        && addressEnd(line, from) >= bounds.trailing;
      if (looksLikeEnglishAddress(value, false, standalone)) emit(index, from);
    });
  });
  return found;
}

/** A store-pickup line prints the store name in front of the address; the name belongs to the pickup point and is masked with it. */
const STORE_NAME_BEFORE_ADDRESS = /^[ \t\u3000]*([\p{Script=Han}A-Za-z0-9][\p{Script=Han}A-Za-z0-9&-]{0,15}?(?:店|門市|營業所))[ \t\u3000]{0,2}$/u;

const MAX_STORE_PREFIX = 24;

function withStoreName(text: string, start: number): number {
  const from = boundedLineStart(text, start, MAX_STORE_PREFIX + 1);
  const before = text.slice(from, start);
  if (before.length > MAX_STORE_PREFIX) return start;
  const store = STORE_NAME_BEFORE_ADDRESS.exec(before);
  return store?.[1] === undefined ? start : from + before.indexOf(store[1]);
}

/** The postal code and the comma-separated city and district an address block prints in front of the street. */
function withLeadingPlaces(text: string, start: number, postalCode: boolean): number {
  const from = boundedLineStart(text, start, MAX_LEADING_CONTEXT);
  const before = text.slice(from, start);
  const match = (postalCode ? LEADING_POSTAL_AND_PLACES : LEADING_PLACES_ONLY).exec(before);
  return from + (match?.index ?? before.length);
}

const MIN_ROAD_NAME = 2;
const ROAD_WORD = /路|街|大道/;
const DISTRICT_WORD = /[區鄉鎮]/;
const STARTS_WITH_CITY = new RegExp(`^${CITY_OR_COUNTY}`, 'u');

/**
 * A road or district name is one unbroken run: whatever precedes a space or line break belongs to other words,
 * so the match starts after the last one. Undefined when fewer than `minimum` characters of the name are left.
 */
function nameStart(text: string, range: readonly [number, number], anchor: RegExp, minimum: number): number | undefined {
  const matched = text.slice(range[0], range[1]);
  const at = matched.search(anchor);
  const brokenAt = at < 0 ? -1 : matched.slice(0, at).search(/\s\S*$/u);
  const from = brokenAt < 0 ? 0 : brokenAt + 1;
  return at - from >= minimum ? range[0] + from : undefined;
}

export function detectAddresses(text: string): Candidate[] {
  const found: Candidate[] = detectEnglishAddresses(text);
  const repaired = normalizeOcrChinese(text);
  const projection = withoutWhitespace(repairOcrDigits(repaired));
  const scan = (pattern: RegExp, postalCode: boolean, confidence: number, reason: string): void => {
    forEachMatch(projection.text, pattern, (match) => {
      const range = projectedRange(projection, match.index, match.index + match[0].length);
      if (!range || !hasBoundedSeparators(text.slice(range[0], range[1]), 128)) return;
      const cityless = !STARTS_WITH_CITY.test(match[0]);
      const from = !postalCode ? nameStart(text, range, ROAD_WORD, MIN_ROAD_NAME) : cityless ? nameStart(text, range, DISTRICT_WORD, 1) : range[0];
      if (from === undefined) return;
      const start = withLeadingPlaces(repaired, withStoreName(text, from), postalCode);
      const placeLine = postalCode ? undefined : POSTAL_AND_PLACE_LINE.exec(repaired.slice(range[1], range[1] + MAX_LEADING_CONTEXT));
      found.push(candidate('address', start, range[1] + (placeLine?.[0].length ?? 0), confidence, reason, 'context'));
    });
  };
  scan(ADDRESS_PATTERN, true, 0.82, '含行政區、道路與門牌號的地址格式');
  scan(STREET_ONLY_PATTERN, false, 0.7, '道路加門牌號的地址格式（沒有行政區）');
  return found;
}
