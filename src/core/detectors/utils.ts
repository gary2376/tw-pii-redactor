import type { Candidate, EvidenceLevel, PiiType } from './types.ts';

export const BOUNDED_SEPARATOR = String.raw`[ \t\u3000.\-]{0,3}(?:\r?\n[ \t\u3000.\-]{0,3})?`;
export const BOUNDED_LABEL_GAP = String.raw`[ \t\u3000]{0,2}(?:\r?\n[ \t\u3000]{0,2})?`;

/** Regex source matching `word` in any letter case, for use inside patterns that must keep `[A-Z]` strict. */
export const caseless = (word: string): string => [...word].map((char) => `[${char.toLowerCase()}${char.toUpperCase()}]`).join('');

/** Regex source for a label whose characters OCR may print with a gap between them, as in `戶 名`. */
export const spacedLabel = (word: string): string => [...word].join(String.raw`[ \t\u3000]?`);

export function labelValueGap(connector = '[：:]?'): string {
  return String.raw`[ \t\u3000]{0,2}${connector}[ \t\u3000]{0,2}(?:\r?\n[ \t\u3000]{0,2})?`;
}

export function hasBoundedSeparators(value: string, maximumSpan: number): boolean {
  if (value.length > maximumSpan || (value.match(/\r?\n/g) ?? []).length > 1) return false;
  return (value.match(/[ \t\u3000.\-\r\n]+/g) ?? []).every((separator) =>
    (separator.match(/[ \t\u3000]/g) ?? []).length <= 2
  );
}

export interface TextLine {
  text: string;
  start: number;
}

/** Lines split on `\n` with the offset of each line start; a trailing `\r` is dropped from the line text. */
export function splitLines(text: string): TextLine[] {
  const lines: TextLine[] = [];
  let start = 0;
  for (;;) {
    const end = text.indexOf('\n', start);
    if (end === -1) {
      lines.push({ text: text.slice(start), start });
      return lines;
    }
    lines.push({ text: text.slice(start, end).replace(/\r$/, ''), start });
    start = end + 1;
  }
}

/** The start of the line holding `position`, looking back at most `limit` characters, so a long line costs a bounded search per call. */
export function boundedLineStart(text: string, position: number, limit: number): number {
  const low = Math.max(0, position - limit);
  const newline = text.slice(low, position).lastIndexOf('\n');
  return newline < 0 ? low : low + newline + 1;
}

export function compactCode(value: string): string {
  return value.replace(/[\s.-]/g, '');
}

export function withoutBlanks(value: string): string {
  return value.replace(/[ \t\u3000\r\n]/g, '');
}

export function repairOcrDigits(value: string): string {
  return value.replace(/[Oo]/g, '0').replace(/[IilL]/g, '1');
}

export function isPrecedingBounded(text: string, start: number, precedingTokenCharacter = /[A-Za-z0-9]/): boolean {
  let before = start - 1;
  while (before >= 0 && /[.-]/.test(text[before] ?? '')) before -= 1;
  return !(before >= 0 && precedingTokenCharacter.test(text[before] ?? ''));
}

export function isFollowingBounded(text: string, end: number, followingTokenCharacter = /[A-Za-z0-9]/): boolean {
  let after = end;
  const boundaryLimit = Math.min(text.length, end + 8);
  while (after < boundaryLimit && /[ \t\u3000.\-\r\n]/.test(text[after] ?? '')) {
    if (text[after] === '\n') return true;
    after += 1;
  }
  if (after === boundaryLimit && after < text.length) return true;
  return after >= text.length || !followingTokenCharacter.test(text[after] ?? '');
}

export function isSeparatedTokenBounded(
  text: string,
  start: number,
  end: number,
  precedingTokenCharacter = /[A-Za-z0-9]/,
  followingTokenCharacter = precedingTokenCharacter,
): boolean {
  return isPrecedingBounded(text, start, precedingTokenCharacter) && isFollowingBounded(text, end, followingTokenCharacter);
}

export interface TextProjection {
  text: string;
  sourceIndices: number[];
}

export function withoutWhitespace(text: string): TextProjection {
  let projected = '';
  const sourceIndices: number[] = [];
  for (let index = 0; index < text.length; index += 1) {
    if (/\s/.test(text[index] ?? '')) continue;
    projected += text[index];
    sourceIndices.push(index);
  }
  return { text: projected, sourceIndices };
}

export function projectedRange(projection: TextProjection, start: number, end: number): [number, number] | undefined {
  const sourceStart = projection.sourceIndices[start];
  const sourceEnd = projection.sourceIndices[end - 1];
  if (sourceStart === undefined || sourceEnd === undefined) return undefined;
  return [sourceStart, sourceEnd + 1];
}

export function digitsOnly(value: string): string {
  return value.replace(/\D/g, '');
}

export function hasContext(text: string, start: number, end: number, pattern: RegExp, radius = 16): boolean {
  pattern.lastIndex = 0;
  return pattern.test(text.slice(Math.max(0, start - radius), Math.min(text.length, end + radius)));
}

export function candidate(
  type: PiiType,
  start: number,
  end: number,
  confidence: number,
  reason: string,
  evidence: EvidenceLevel,
): Candidate {
  return { type, start, end, confidence, reason, evidence };
}

export function captureRange(match: RegExpExecArray, group = 0): [number, number] | undefined {
  const range = match.indices?.[group];
  if (!range || range[0] < 0 || range[1] < range[0]) return undefined;
  return [range[0], range[1]];
}

export function forEachMatch(text: string, expression: RegExp, visit: (match: RegExpExecArray) => void): void {
  expression.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = expression.exec(text)) !== null) {
    visit(match);
    if (match[0].length === 0) expression.lastIndex += 1;
  }
}

export function forEachBoundedToken(
  text: string,
  expression: RegExp,
  maximumSpan: number,
  tokenCharacters: { preceding?: RegExp; following?: RegExp },
  visit: (start: number, end: number, match: RegExpExecArray) => void,
): void {
  forEachMatch(text, expression, (match) => {
    const start = match.index;
    const end = start + match[0].length;
    if (!hasBoundedSeparators(match[0], maximumSpan)) return;
    if (!isSeparatedTokenBounded(text, start, end, tokenCharacters.preceding, tokenCharacters.following)) return;
    visit(start, end, match);
  });
}

/** `expression` needs the `d` flag; capture group 1 is the value. */
export function forEachCapture(
  text: string,
  expression: RegExp,
  maximumSpan: number | undefined,
  visit: (value: string, start: number, end: number) => void,
): void {
  forEachMatch(text, expression, (match) => {
    const range = captureRange(match, 1);
    const value = match[1] ?? '';
    if (!range || (maximumSpan !== undefined && !hasBoundedSeparators(value, maximumSpan))) return;
    visit(value, range[0], range[1]);
  });
}
