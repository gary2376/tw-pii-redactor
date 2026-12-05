import { CARD_CONTEXT_LINES, cardNumberRuns, hasCardBackClue, hasCardBrandEvidence, hasCardFaceEvidence, hasCardNumberWithBrandAndExpiry, hasCheckoutWords, hasReceiptWords, hasTransferWords, hasSignaturePanelCaption, hasStrongCardFaceEvidence, isCardholderNameLine, isDigitGroupLine, isExpiryLine, lineWindow } from './card-context.ts';
import { HOUSEHOLD_LABELS, HOUSEHOLD_LABELS_NEEDED, HOUSEHOLD_VALUE_ROWS_NEEDED, NOTICE_WORDS, NOTICE_WORDS_EN, bareRocDate, compactLine, englishFieldKinds, hasEnglishDocumentNumber, idBackLabelsWithNext, ID_BACK_VETO, permitMarkers, titleLines, type DocumentKind, type IdBackLabel, type PermitMarker, type TitleLine } from './documents.ts';
import { normalizeForDetection } from './normalize.ts';
import { passportEvidence } from './passport.ts';
import { hasPostalLabel, postalNumberGroups } from './postal.ts';
import { isValidArc, isValidTaiwanId } from './validators.ts';

export type DocumentGuess = DocumentKind | 'idLayout' | 'creditCard' | 'idCardBack' | 'internationalPermit';

export interface DocumentAssessment {
  /** Two independent features agree, close together on the page: safe to switch 證件模式 on. */
  confirmed: DocumentGuess | null;
  /** One feature only, or two that do not hold together: worth a one-line suggestion, never a switch. */
  suspected: DocumentGuess | null;
}

/** Two features count as one document only when their lines are at most this many lines apart. */
export const PROXIMITY_LINES = 5;
const PASSPORT_WINDOW_LINES = 8;
const LICENSE_WINDOW_LINES = 8;
const REGISTER_WINDOW_LINES = 25;
const PASSBOOK_WINDOW_LINES = 6;
const LICENSE_DATES_NEEDED = 2;
const ID_BACK_WINDOW_LINES = 8;
const ID_BACK_KINDS_NEEDED = 3;
const ID_BACK_ROWS_NEEDED = 3;
const ENGLISH_WINDOW_LINES = 8;
const ENGLISH_MARKERS_NEEDED = 2;
const PERMIT_WINDOW_LINES = 24;
const PERMIT_KINDS_NEEDED = 2;
/** A licence prints its birth, validity and issue dates as yyy.mm.dd; OCR may turn the last 0 into O or Q. */
const DOTTED_ROC_DATE = /(?<![0-9])(\d{2,3})\.(\d{1,2})\.([0-9OQ]{1,2})(?![0-9])/;
/** A licence number whose tail the source blanked out still starts with a letter and a few digits. */
const LICENSE_NUMBER_SHAPE = /(?<![A-Za-z0-9])[A-Z]\d{3,9}(?![A-Za-z])/;
const NOTICE_REACH_LINES = 3;
const VALUE_ROW = /[：:][ \t]*[^\s：:]/;
const CONTROL_NUMBER = /(?<![0-9])\d{13}(?![0-9])/;
const ID_TOKEN = /(?<![A-Za-z0-9])[A-Z](?:[ \t.-]?[0-9A-D]){9}(?![A-Za-z0-9])/g;
const ID_SEPARATORS = /[ \t.-]/g;
/** The old ID card keeps its number a few lines below the title, with the birth and issue dates between them; the dates vouch for the distance. */
const ID_TITLE_REACH_LINES = 8;
const RESIDENT_REACH_LINES = 10;
const CHINESE_ROC_DATE = /民[ \t]?國[ \t]?\d{2,3}[ \t]?年[ \t]?\d{1,2}[ \t]?月[ \t]?\d{1,2}[ \t]?日/;
/** Resident certificate numbers: two letters and 7 or 8 digits (OCR drops one), one letter and 9 digits, or the old letter-8/9-digits form. */
const ARC_NUMBER_SHAPE = /(?<![A-Za-z0-9])(?:[A-Z]{2}\d{7,8}|[A-Z]\d{9})(?![A-Za-z0-9])/;
const ID_SHAPED_TOKEN = /^[A-Z][12]\d{8}$/;
const BARE_ID_SHAPE = /^[A-Z](?:[12]|[89A-D])\d{8}$/;

const passesIdChecksum = (value: string): boolean => isValidTaiwanId(value) || isValidArc(value);

/** The lines of one page with the per-line facts the document rules share, each computed at most once. */
export class DocumentPage {
  private readonly validIds = new Map<number, boolean>();
  private readonly shapedTokens = new Map<number, boolean>();
  private readonly bareIds = new Map<number, 'valid' | 'shape' | 'none'>();
  private mrz: boolean | undefined;
  private idBackHits: IdBackLabel[][] | undefined;
  private permitHits: PermitMarker[][] | undefined;
  private reach = { from: 0, to: 0 };

  readonly lines: readonly string[];

  constructor(lines: readonly string[]) {
    this.lines = lines;
  }

  hasValidId(line: number): boolean {
    let known = this.validIds.get(line);
    if (known === undefined) {
      const text = normalizeForDetection(this.lines[line] ?? '').text;
      known = [...text.matchAll(ID_TOKEN)].some((match) => passesIdChecksum(match[0].replace(ID_SEPARATORS, '')));
      this.validIds.set(line, known);
    }
    return known;
  }

  validIdNear(line: number, distance: number): boolean {
    return this.near(line, distance, (at) => this.hasValidId(at));
  }

  /** The first line, nearest the title, that passes `test`; the span of the lines it reached is kept so a veto can cover the whole stretch of evidence. */
  private near(line: number, distance: number, test: (at: number) => boolean, record = true): boolean {
    for (let offset = 0; offset <= distance; offset += 1) {
      for (const at of offset === 0 ? [line] : [line - offset, line + offset]) {
        if (at < 0 || at >= this.lines.length || !test(at)) continue;
        if (record) this.reach = { from: Math.min(this.reach.from, at), to: Math.max(this.reach.to, at) };
        return true;
      }
    }
    return false;
  }

  /** An ID-shaped token anywhere in the line; the checksum is not checked, because OCR often misreads one digit. */
  private hasShapedToken(line: number): boolean {
    let known = this.shapedTokens.get(line);
    if (known === undefined) {
      const text = normalizeForDetection(this.lines[line] ?? '').text;
      known = [...text.matchAll(ID_TOKEN)].some((match) => ID_SHAPED_TOKEN.test(match[0].replace(ID_SEPARATORS, '')));
      this.shapedTokens.set(line, known);
    }
    return known;
  }

  private isTwelveDigitLine(line: number): boolean {
    const text = this.lines[line] ?? '';
    return /^[ \t]*\d(?:[ \t]?\d){11}[ \t]*$/.test(text);
  }

  /** A standalone ID-shaped line, a standalone 12-digit line and a standalone date line, all within a few lines of each other. */
  private nhiLayout(): boolean {
    return this.lines.some((_, twelve) => {
      if (!this.isTwelveDigitLine(twelve)) return false;
      for (let id = Math.max(0, twelve - PROXIMITY_LINES); id <= Math.min(this.lines.length - 1, twelve + PROXIMITY_LINES); id += 1) {
        if (this.bareId(id) === 'none') continue;
        for (let date = Math.max(0, twelve - PROXIMITY_LINES); date <= Math.min(this.lines.length - 1, twelve + PROXIMITY_LINES); date += 1) {
          if (bareRocDate(this.lines[date] ?? '') === null) continue;
          if (Math.max(twelve, id, date) - Math.min(twelve, id, date) <= PROXIMITY_LINES) return true;
        }
      }
      return false;
    });
  }

  private bareId(line: number): 'valid' | 'shape' | 'none' {
    let known = this.bareIds.get(line);
    if (known === undefined) {
      const compact = compactLine(this.lines[line] ?? '');
      known = !BARE_ID_SHAPE.test(compact) ? 'none' : passesIdChecksum(compact) ? 'valid' : 'shape';
      this.bareIds.set(line, known);
    }
    return known;
  }

  /** An ID number line and a bare ROC date line, each alone on its line, a few lines apart. */
  idLayout(requireChecksum: boolean): boolean {
    return this.lines.some((text, date) => {
      if (bareRocDate(text) === null) return false;
      for (let at = Math.max(0, date - PROXIMITY_LINES); at <= Math.min(this.lines.length - 1, date + PROXIMITY_LINES); at += 1) {
        const id = this.bareId(at);
        if (id === 'valid' || (!requireChecksum && id === 'shape')) return true;
      }
      return false;
    });
  }

  private hasMrz(): boolean {
    this.mrz ??= passportEvidence(this.lines.join('\n')).mrz;
    return this.mrz;
  }

  private lineMatches(at: number, pattern: RegExp): boolean {
    return pattern.test(this.lines[at] ?? '');
  }

  private hasPlausibleDottedDate(at: number): boolean {
    const match = DOTTED_ROC_DATE.exec(this.lines[at] ?? '');
    if (!match) return false;
    const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3]?.replace(/[OQ]/g, '0'))];
    return year >= 1 && year <= 130 && month >= 1 && month <= 12 && day >= 1 && day <= 31;
  }

  private datedLinesNear(line: number, distance: number): number {
    let count = 0;
    for (let at = Math.max(0, line - distance); at <= Math.min(this.lines.length - 1, line + distance); at += 1) {
      if (this.hasPlausibleDottedDate(at)) count += 1;
    }
    return count;
  }

  private noticeNear(line: number): boolean {
    return this.near(line, NOTICE_REACH_LINES, (at) => NOTICE_WORDS.test(this.lines[at] ?? ''), false);
  }

  /**
   * An application form, a reissue form or a how-to page names its document in a title and lists its fields without
   * being one. The notice words are looked for beside the title and in every line from the title to the evidence
   * that corroborated it, so evidence the title reaches over a notice line cannot vouch for it.
   */
  private noticeAround(title: number): boolean {
    const isNotice = (at: number): boolean => NOTICE_WORDS.test(this.lines[at] ?? '') || NOTICE_WORDS_EN.test(this.lines[at] ?? '');
    const from = Math.min(title - NOTICE_REACH_LINES, this.reach.from);
    const to = Math.max(title + NOTICE_REACH_LINES, this.reach.to);
    for (let at = Math.max(0, from); at <= Math.min(this.lines.length - 1, to); at += 1) if (isNotice(at)) return true;
    return false;
  }

  /** Evidence with no single line, such as an MRZ anywhere on the page, covers the window a title looks over. */
  private reachWindow(title: number): void {
    this.reach = { from: Math.min(this.reach.from, title - PASSPORT_WINDOW_LINES), to: Math.max(this.reach.to, title + PASSPORT_WINDOW_LINES) };
  }

  /** Label kinds and value rows near the title; a notice that only names the fields has labels but no rows. */
  private registerCorroborated(line: number): boolean {
    const raw = this.lines.slice(Math.max(0, line - REGISTER_WINDOW_LINES), line + REGISTER_WINDOW_LINES + 1);
    const compact = raw.map(compactLine);
    const kinds = HOUSEHOLD_LABELS.filter((label) => compact.some((text) => label.test(text))).length;
    const rows = raw.filter((text, at) => VALUE_ROW.test(text) && HOUSEHOLD_LABELS.some((label) => label.test(compact[at] ?? ''))).length;
    return kinds >= HOUSEHOLD_LABELS_NEEDED && rows >= HOUSEHOLD_VALUE_ROWS_NEEDED && !this.noticeNear(line);
  }

  /** A full title needs one of the label or number lines; a short word like 存摺 needs both. */
  private passbookCorroborated(title: TitleLine): boolean {
    const labelled = this.near(title.line, PASSBOOK_WINDOW_LINES, (at) => hasPostalLabel(this.lines[at] ?? ''));
    const numbered = this.near(title.line, PASSBOOK_WINDOW_LINES, (at) => postalNumberGroups(this.lines[at] ?? '').length >= 2);
    return title.full ? labelled || numbered : labelled && numbered;
  }

  /** The issuer title with a licence-number shape, and for the dates path plausible ROC dates; notice pages fail on their words. */
  private licenseCorroborated(title: TitleLine): boolean {
    if (!title.full || this.noticeNear(title.line)) return false;
    const numbered = this.near(title.line, LICENSE_WINDOW_LINES, (at) => this.lineMatches(at, LICENSE_NUMBER_SHAPE));
    return this.near(title.line, PROXIMITY_LINES, (at) => this.hasShapedToken(at))
      || this.near(title.line, LICENSE_WINDOW_LINES, (at) => this.lineMatches(at, CONTROL_NUMBER))
      || (numbered && this.datedLinesNear(title.line, LICENSE_WINDOW_LINES) >= LICENSE_DATES_NEEDED);
  }

  private idCorroborated(title: TitleLine): boolean {
    return this.validIdNear(title.line, PROXIMITY_LINES)
      || (title.kind === 'idCard' && title.full && this.near(title.line, PROXIMITY_LINES, (at) => this.hasShapedToken(at)))
      || (title.kind === 'idCard' && title.full && this.near(title.line, ID_TITLE_REACH_LINES, (at) => this.hasShapedToken(at)) && this.near(title.line, ID_TITLE_REACH_LINES, (at) => this.lineMatches(at, CHINESE_ROC_DATE)))
      || (title.kind === 'residentCard' && ((this.hasMrz() && (this.reachWindow(title.line), true)) || this.near(title.line, RESIDENT_REACH_LINES, (at) => this.lineMatches(at, ARC_NUMBER_SHAPE))))
      || (title.kind === 'nhiCard' && this.near(title.line, PROXIMITY_LINES, (at) => this.hasShapedToken(at) || this.isTwelveDigitLine(at)))
      || (title.kind === 'driverLicense' && this.licenseCorroborated(title));
  }

  private passportCorroborated(title: TitleLine): boolean {
    if (this.hasMrz()) {
      this.reachWindow(title.line);
      return true;
    }
    const window = this.lines.slice(Math.max(0, title.line - PASSPORT_WINDOW_LINES), title.line + PASSPORT_WINDOW_LINES + 1);
    const numbered = passportEvidence(window.join('\n')).number;
    if (numbered) this.reachWindow(title.line);
    return numbered;
  }

  /** Three or more kinds of the labels 父 母 配偶 役別 出生地 住址, each with a value, on three or more lines within a few lines of each other. */
  private idBack(): boolean {
    const hits = (this.idBackHits ??= this.lines.map((line, at) => idBackLabelsWithNext(line, this.lines[at + 1])));
    return hits.some((own, start) => {
      if (own.length === 0) return false;
      const window = hits.slice(start, start + ID_BACK_WINDOW_LINES);
      const kinds = new Set(window.flat());
      return kinds.size >= ID_BACK_KINDS_NEEDED
        && ((kinds.has('father') && kinds.has('mother')) || kinds.has('service'))
        && window.filter((labels) => labels.length > 0).length >= ID_BACK_ROWS_NEEDED
        && !this.near(start, ID_BACK_WINDOW_LINES, (at) => ID_BACK_VETO.test(this.lines[at] ?? ''));
    });
  }

  /**
   * Two kinds of what an international driving permit prints (its title, the convention it cites, the permit
   * number label, the domestic licence label) within one stretch of lines, and no notice word from the first of
   * them to the last. A how-to page or an application form names the same things and carries notice words.
   */
  private internationalPermit(): boolean {
    const hits = (this.permitHits ??= this.lines.map(permitMarkers));
    return hits.some((own, start) => {
      if (own.length === 0) return false;
      const window = hits.slice(start, start + PERMIT_WINDOW_LINES);
      if (new Set(window.flat()).size < PERMIT_KINDS_NEEDED) return false;
      const last = start + window.reduce((index, labels, at) => (labels.length > 0 ? at : index), 0);
      for (let at = Math.max(0, start - NOTICE_REACH_LINES); at <= Math.min(this.lines.length - 1, last + NOTICE_REACH_LINES); at += 1) {
        if (NOTICE_WORDS.test(this.lines[at] ?? '') || NOTICE_WORDS_EN.test(this.lines[at] ?? '')) return false;
      }
      return true;
    });
  }

  private foreignNoticeNear(line: number): boolean {
    return this.near(line, ENGLISH_WINDOW_LINES, (at) => NOTICE_WORDS_EN.test(this.lines[at] ?? ''), false);
  }

  /** An English document title, with two kinds of field markers or a document number close by, and no notice word around it. */
  private foreignCorroborated(title: TitleLine): boolean {
    if (this.foreignNoticeNear(title.line)) return false;
    const kinds = new Set<string>();
    for (let at = Math.max(0, title.line - ENGLISH_WINDOW_LINES); at <= Math.min(this.lines.length - 1, title.line + ENGLISH_WINDOW_LINES); at += 1) {
      for (const kind of englishFieldKinds(this.lines[at] ?? '')) kinds.add(kind);
    }
    return kinds.size >= ENGLISH_MARKERS_NEEDED
      || this.near(title.line, ENGLISH_WINDOW_LINES, (at) => hasEnglishDocumentNumber(this.lines[at] ?? ''));
  }

  /** The title's own evidence, then the notice veto over every line between the title and that evidence. */
  private titleEvidence(title: TitleLine, evidence: (title: TitleLine) => boolean): boolean {
    this.reach = { from: title.line, to: title.line };
    return evidence(title) && !this.noticeAround(title.line);
  }

  private corroborated(title: TitleLine): boolean {
    switch (title.kind) {
      case 'passport': return this.titleEvidence(title, (own) => this.passportCorroborated(own));
      case 'householdRegister': return this.registerCorroborated(title.line);
      case 'postPassbook': return this.passbookCorroborated(title);
      case 'foreignId': return this.foreignCorroborated(title);
      case 'idCard':
      case 'nhiCard':
      case 'driverLicense':
      case 'residentCard': return this.titleEvidence(title, (own) => this.idCorroborated(own));
      default: {
        const unhandled: never = title.kind;
        return unhandled;
      }
    }
  }

  /**
   * A card-number-shaped token with card-face evidence beside it: an expiry date, a CVV with its value, or a word
   * only a card face prints. A brand word, 信用卡 or a bank name next to a number is not enough, since orders,
   * invoices and member cards carry those too.
   */
  private cardLayout(receipt: boolean): boolean {
    const text = this.lines.join('\n');
    const evidenced = receipt ? hasStrongCardFaceEvidence : hasCardFaceEvidence;
    return cardNumberRuns(text).some(({ start, end }) => evidenced(lineWindow(text, start, end, Math.max(CARD_CONTEXT_LINES, PROXIMITY_LINES))));
  }

  /** The caption above a signature panel with a second card-back clue, on a page that is not a receipt, invoice or cheque. */
  private cardBack(receipt: boolean): boolean {
    return !receipt && hasSignaturePanelCaption(this.lines.join('\n')) && hasCardBackClue(this.lines);
  }

  /**
   * A card face whose number OCR could not read: a brand or bank word, a capital-letter name line, and a validity
   * line or a line of digit groups, all within a few lines of the name. Each part alone is common on any page, and on
   * a receipt, invoice or transfer slip only a word or code a card face alone prints counts.
   */
  private embossedFace(receipt: boolean): boolean {
    return this.lines.some((line, name) => {
      if (!isCardholderNameLine(line)) return false;
      const window = this.lines.slice(Math.max(0, name - PROXIMITY_LINES), name + PROXIMITY_LINES + 1);
      const others = window.filter((text) => text !== line);
      return others.some((text) => hasCardBrandEvidence(text))
        && others.some((text) => isExpiryLine(text) || isDigitGroupLine(text))
        && !others.some(hasCheckoutWords)
        && (!receipt || hasStrongCardFaceEvidence(others.join('\n')));
    });
  }

  assess(): DocumentAssessment {
    const titles = titleLines(this.lines);
    const confirmed = titles.find((title) => this.corroborated(title));
    if (confirmed) return { confirmed: confirmed.kind, suspected: null };
    if (this.idLayout(true)) return { confirmed: 'idLayout', suspected: null };
    if (this.nhiLayout()) return { confirmed: 'nhiCard', suspected: null };
    const text = this.lines.join('\n');
    const receipt = hasReceiptWords(text) || (hasTransferWords(text) && !hasCardNumberWithBrandAndExpiry(text));
    if (this.cardLayout(receipt) || this.embossedFace(receipt) || this.cardBack(receipt)) return { confirmed: 'creditCard', suspected: null };
    if (this.idBack()) return { confirmed: 'idCardBack', suspected: null };
    if (this.internationalPermit()) return { confirmed: 'internationalPermit', suspected: null };
    const suspected = titles.find((title) => title.kind !== 'foreignId' || !this.foreignNoticeNear(title.line));
    return { confirmed: null, suspected: suspected?.kind ?? (this.idLayout(false) ? 'idLayout' : null) };
  }
}

export function assessDocument(text: string): DocumentAssessment {
  return new DocumentPage(text.split('\n')).assess();
}
