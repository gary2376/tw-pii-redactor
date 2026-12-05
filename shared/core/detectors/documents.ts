export type DocumentKind = 'idCard' | 'nhiCard' | 'driverLicense' | 'residentCard' | 'passport' | 'householdRegister' | 'postPassbook' | 'foreignId';

export interface TitleRule {
  kind: DocumentKind;
  pattern: RegExp;
  /** The complete document name, not a short word that also appears in chat. */
  full?: true;
  /** A raw line this word makes a sentence about the document instead of its title. */
  unless?: RegExp;
  /** The raw line must hold no lowercase letter: a title is printed in capitals, a mixed-case line is a sentence or a form caption. */
  capitals?: true;
}

/** Notice, instruction and news pages that name an English document without being one. */
export const NOTICE_WORDS_EN = /\b(?:apply|applying|application|renew\w*|how to|requirements?|faq|news|guide|instructions?|fees?|appointments?|eligib\w*|notice|replac\w*|office|forms?|upload|booking|rental|visa|guest|select|enter|required|submit|please|pay)\b/i;

/**
 * A title is a short line that is nothing but the document name plus a little OCR noise.
 * A sentence that merely mentions the document is longer and never matches. Patterns run
 * on the line with everything except letters and digits removed, upper-cased.
 */
const TITLE_RULES: readonly TitleRule[] = [
  { kind: 'idCard', pattern: /^.{0,2}(?:中華民國)?國民身[分份][證証].{0,2}$/u, full: true },
  { kind: 'idCard', pattern: /^.?身[分份]證.?$/u },
  { kind: 'idCard', pattern: /^.{0,2}[统統]一[编編]號.{0,2}$/u },
  { kind: 'nhiCard', pattern: /^.{0,4}(?:全民健康保[險险]?|NATIONALHEALTHINSURANCE)(?:IC卡|ICCARD|保險憑證)?.?$/u },
  { kind: 'driverLicense', pattern: /^.{0,2}(?:中華民國)?(?:汽車|機車)?駕(?:.{0,2}執)?照.{0,2}$/u },
  { kind: 'driverLicense', pattern: /交通部.{0,8}駕.{0,2}[執执]照/u, full: true },
  { kind: 'householdRegister', pattern: /^.{0,2}戶(?:籍[謄腾騰]本|口名[簿薄]).{0,10}$/u, full: true },
  { kind: 'postPassbook', pattern: /^.{0,2}(?:[郵邮鄱]政)?(?:存[簿薄])?[儲储]金[簿薄].{0,2}$/u, full: true },
  { kind: 'postPassbook', pattern: /^.?存[摺折簿薄].?$/u },
  { kind: 'residentCard', pattern: /^.{0,2}(?:中華民國|外僑)?居留證.{0,2}$/u },
  { kind: 'passport', pattern: /^.{0,4}(?:(?:REPUBLICOFCHINA|TAIWAN)?PASSPORT|護照).{0,3}$/u },
  { kind: 'foreignId', pattern: /^[A-Z]{0,24}(?:DRIVER|DRIVING)S?(?:LICEN[CS]E|PERMIT)[A-Z]{0,6}$/, full: true, unless: NOTICE_WORDS_EN, capitals: true },
  { kind: 'foreignId', pattern: /^[A-Z]{0,24}IDENTITYCARD[A-Z]{0,4}$|^(?:NATIONAL|PHOTO)?IDCARD$|^[A-Z]{0,16}NATIONALID(?:CARD)?$|^(?:PERMANENT|TEMPORARY)?RESIDENTCARD$|^RESIDENCEPERMIT$/, full: true, unless: NOTICE_WORDS_EN, capitals: true },
];

/** Fields a household register prints on every page, each written the way OCR tends to misread it. */
export const HOUSEHOLD_LABELS: readonly RegExp[] = [
  /戶[號号別别]/u,
  /戶[長长畏]/u,
  /身分.{0,2}[統统]一[編编]/u,
  /出生[日曰]期/u,
  /記事/u,
  /配偶/u,
  /出生[別别]/u,
  /出生地/u,
];
export const HOUSEHOLD_LABELS_NEEDED = 3;
/** Rows that print a label followed by a value (or an X placeholder), which a page listing the field names does not have. */
export const HOUSEHOLD_VALUE_ROWS_NEEDED = 3;
/** Instruction and notice pages name documents and fields without being one. */
export const NOTICE_WORDS = /申請|申请|說明|说明|須知|须知|公告|注意事項|注意事项|辦理|办理|換補發|换补发|表單|表单|登記[書表]|登记[书表]/u;

export type PermitMarker = 'title' | 'convention' | 'permitNumber' | 'domestic';

/**
 * What an international driving permit prints, found anywhere in a line: the two pages of the booklet sit side by
 * side in one scan, so OCR joins their lines and no line is only a title. Patterns run on the compacted line.
 */
const PERMIT_MARKERS: readonly { kind: PermitMarker; pattern: RegExp }[] = [
  { kind: 'title', pattern: /INTERNATIONAL(?:MOTORTRAFFIC|DRIVING(?:PERMIT|LICEN[CS]E)|DRIVERS?PERMIT)|國際駕.{0,2}[執执]照/u },
  { kind: 'convention', pattern: /CONVENTIONON.{0,14}ROADTRAFFIC|道路交通公[約约]/u },
  { kind: 'permitNumber', pattern: /INTERNATIONALDRIVINGPERMITNO|國際字第/u },
  { kind: 'domestic', pattern: /NOOFDOMESTIC|國[內内]駕.{0,2}照字?號/u },
];

export function permitMarkers(line: string): PermitMarker[] {
  const compact = compactLine(line);
  return compact.length === 0 ? [] : PERMIT_MARKERS.filter(({ pattern }) => pattern.test(compact)).map(({ kind }) => kind);
}

export type EnglishFieldKind = 'number' | 'birth' | 'family' | 'given' | 'address' | 'sex' | 'expiry' | 'issue' | 'class';

/**
 * Field markers an English identity document prints. A marker counts only as the first word of a line and only
 * with a value after it on the same line: a bare caption is what a form prints, a licence prints the value.
 */
const ENGLISH_FIELD_MARKERS: readonly { kind: EnglishFieldKind; start: RegExp }[] = [
  { kind: 'number', start: /^[^A-Za-z]{0,4}(?:DLN|DL[ ]?NO|LIC(?:ENSE|ENCE)?\.?[ ]?(?:NO|NUMBER)|ID[ ]?(?:NO|NUMBER))(?![A-Za-z])/i },
  { kind: 'birth', start: /^[^A-Za-z]{0,4}(?:DOB|DATE[ ]OF[ ]BIRTH)(?![A-Za-z])/i },
  { kind: 'family', start: /^[^A-Za-z]{0,4}(?:FAMILY[ ]NAME|SURNAME|LAST[ ]NAME)(?![A-Za-z])/i },
  { kind: 'given', start: /^[^A-Za-z]{0,4}(?:GIVEN[ ]NAMES?|FIRST[ ]NAME)(?![A-Za-z])/i },
  { kind: 'address', start: /^[^A-Za-z]{0,4}(?:ADDRESS|ADDR)(?![A-Za-z])/i },
  { kind: 'sex', start: /^[^A-Za-z]{0,4}(?:SEX|GENDER)(?![A-Za-z])/i },
  { kind: 'expiry', start: /^[^A-Za-z]{0,4}(?:EXP|EXPIRES|EXPIRY|DATE[ ]OF[ ]EXPIRY)(?![A-Za-z])/i },
  { kind: 'issue', start: /^[^A-Za-z]{0,4}(?:ISS|ISSUED|DATE[ ]OF[ ]ISSUE)(?![A-Za-z])/i },
  { kind: 'class', start: /^[^A-Za-z]{0,4}CLASS(?![A-Za-z])/i },
];

export function englishFieldKinds(line: string): EnglishFieldKind[] {
  const text = line.trim();
  return ENGLISH_FIELD_MARKERS.filter(({ start }) => {
    const match = start.exec(text);
    return match !== null && /[A-Za-z0-9]/.test(text.slice(match[0].length));
  }).map(({ kind }) => kind);
}

/** A document number in capitals: one to three letters then at least six digits, with single separators allowed. */
const ENGLISH_DOCUMENT_NUMBER = /(?<![A-Za-z0-9])[A-Z]{1,3}[ -]?\d{3,12}(?:[ -]\d{2,5}){0,3}(?![A-Za-z0-9])/g;
const MIN_NUMBER_DIGITS = 6;

export const hasEnglishDocumentNumber = (line: string): boolean =>
  [...line.matchAll(ENGLISH_DOCUMENT_NUMBER)].some((match) => (match[0].match(/\d/g)?.length ?? 0) >= MIN_NUMBER_DIGITS);

/** Pages that print the same labels without being an ID card back: family and school forms, contact sheets and notices. */
export const ID_BACK_VETO = /申請|申请|說明|说明|須知|须知|公告|注意事項|注意事项|辦理|办理|家庭|學生|学生|家長|家长|聯絡|联络|在學|職業|职业|電話|电话|手機|手机|\bTEL\b/i;

export type IdBackLabel = 'father' | 'mother' | 'spouse' | 'service' | 'birthplace' | 'address';

const ID_BACK_PARENTS_LINE_MAX = 14;

/**
 * The labels the back of a Taiwan ID card prints, read from the start of a line and only when a value follows:
 * the parents share one line, and 役別 may share the spouse line. The one-character labels need a short line, so a
 * sentence that starts with 父 or 母 is not one.
 */
const ID_BACK_ALONE: readonly [RegExp, IdBackLabel][] = [
  [/^父$/u, 'father'], [/^母$/u, 'mother'], [/^配[偶耦]$/u, 'spouse'], [/^役[別别]$/u, 'service'], [/^出生地$/u, 'birthplace'], [/^住址$/u, 'address'],
];
const ID_BACK_NAME_VALUE = /^\p{Script=Han}{2,4}$/u;

/** A label alone on its line counts when the next line is its value: a 2 to 4 character name for 父 and 母, any value for the others. */
export function idBackLabelsWithNext(line: string, next: string | undefined): IdBackLabel[] {
  const own = idBackLabels(line);
  if (own.length > 0 || next === undefined) return own;
  const compact = compactLine(line);
  const value = compactLine(next);
  const label = ID_BACK_ALONE.find(([pattern]) => pattern.test(compact))?.[1];
  if (!label || value.length === 0) return [];
  const single = label === 'father' || label === 'mother';
  if (single ? !ID_BACK_NAME_VALUE.test(value) : value.length < 1 || (value.length < 2 && value !== '無')) return [];
  return [label];
}

export function idBackLabels(line: string): IdBackLabel[] {
  const compact = compactLine(line);
  const found: IdBackLabel[] = [];
  const short = compact.length <= ID_BACK_PARENTS_LINE_MAX;
  if (short && /^父.{2,}/u.test(compact)) found.push('father');
  if (short && (/^母.{2,}/u.test(compact) || /^父.{2,5}母.{2,}/u.test(compact))) found.push('mother');
  if (/^配[偶耦].{2,}/u.test(compact)) found.push('spouse');
  if (/^役[別别].{1,}/u.test(compact) || /^配[偶耦].{2,}役[別别]/u.test(compact)) found.push('service');
  if (/^出生地.{2,}/u.test(compact)) found.push('birthplace');
  if (/^住址.{2,}/u.test(compact)) found.push('address');
  return found;
}

const MAX_TITLE_LENGTH = 40;
/** A title is the first thing on a page: only these first lines are read, so a long chat or a notice that mentions a document far below is not taken for one. */
export const TITLE_SCAN_LINES = 12;
const MAX_TITLE_LINES = 20;

export const compactLine = (line: string): string => line.replace(/[^\p{L}\p{N}]/gu, '').toUpperCase();

export interface TitleLine {
  kind: DocumentKind;
  line: number;
  full: boolean;
}

/** The first few title lines of the page, in line order. A page holds a handful of titles; the cap bounds the work on hostile input. */
export function titleLines(lines: readonly string[]): TitleLine[] {
  const found: TitleLine[] = [];
  for (let line = 0; line < Math.min(lines.length, TITLE_SCAN_LINES) && found.length < MAX_TITLE_LINES; line += 1) {
    const compact = compactLine(lines[line] ?? '');
    if (compact.length === 0 || compact.length > MAX_TITLE_LENGTH) continue;
    for (const rule of TITLE_RULES) if (rule.pattern.test(compact) && !rule.unless?.test(lines[line] ?? '') && !(rule.capitals && /[a-z]/.test(lines[line] ?? ''))) found.push({ kind: rule.kind, line, full: rule.full === true });
  }
  return found;
}

export function titleMatches(text: string): TitleRule[] {
  const kinds = new Set(titleLines(text.split('\n')).map((title) => title.kind));
  return TITLE_RULES.filter((rule) => kinds.has(rule.kind));
}

const BARE_ROC_DATE = /^[ \t]*(\d{2,3})\/(\d{1,2})\/(\d{1,2})[ \t]*$/;

export function bareRocDate(line: string): string | null {
  const match = BARE_ROC_DATE.exec(line);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  return year >= 1 && year <= 130 && month >= 1 && month <= 12 && day >= 1 && day <= 31 ? `${match[1]}/${match[2]}/${match[3]}` : null;
}
