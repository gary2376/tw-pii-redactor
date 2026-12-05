import type { Candidate } from './types.ts';
import { BOUNDED_LABEL_GAP, BOUNDED_SEPARATOR, candidate, caseless, forEachCapture, forEachMatch, hasBoundedSeparators, labelValueGap, splitLines } from './utils.ts';

const SMS_CODE_PATTERN = new RegExp(`(?:驗證碼|验证码|验证碼|驗證码|认证码|認證碼|OTP|識別碼|识别码)${labelValueGap('(?:是|為|为|:|：)?')}([A-Za-z0-9](?:${BOUNDED_SEPARATOR}[A-Za-z0-9]){3,7})(?!${BOUNDED_SEPARATOR}[A-Za-z0-9])`, 'gid');
const ENGLISH_CODE_VALUE = '([A-Za-z0-9]{4,24})(?![A-Za-z0-9])';
const STRONG_ENGLISH_LABELS = [
  ...['Authorization', 'Auth', 'Access', 'Confirmation', 'Verification', 'Security', 'Reference'].map((word) => `${caseless(word)}[ \\t]{1,2}${caseless('Code')}`),
  caseless('Passcode'),
].join('|');
const ENGLISH_CODE_PATTERN = new RegExp(`(?<![A-Za-z])(?:${STRONG_ENGLISH_LABELS}|PIN)(?![A-Za-z])${labelValueGap('[:：]?')}${ENGLISH_CODE_VALUE}`, 'gd');
/** The value printed above a strong label: its own line, all capitals and digits, and the next line holds only the label. */
const CODE_VALUE_LINE = /^[ \t\u3000]{0,2}([A-Z0-9]{4,12})[ \t\u3000]{0,2}$/d;
const STRONG_LABEL_LINE = new RegExp(`^[ \\t\\u3000]{0,2}(?:${STRONG_ENGLISH_LABELS})[ \\t\\u3000]{0,2}[:：]?[ \\t\\u3000]{0,2}$`);
const OCR_CONFUSED_CODE = /^[IOl]{4,8}$/;
const LOWERCASE_RUN = /[a-z]{6,}/;
const MIN_DIGITS_WITH_LOWERCASE = 2;
/** A wrapped form label puts its first word beside the value and `Code` on the next line; the bare word needs a letter-and-digit value to stay clear of prose. */
const BARE_AUTHORIZATION_PATTERN = new RegExp(`(?<![A-Za-z])${caseless('Authorization')}[ \\t]{1,2}[:：]?[ \\t]{0,2}([A-Za-z0-9]{8,24})(?![A-Za-z0-9])`, 'gd');
/** One OCR line of a wrapped token; OCR sometimes adds one stray character, set off by a blank, at either end. */
const WRAPPED_TOKEN_LINE = /^[ \t\u3000]{0,2}((?:[A-Za-z0-9][ \t]{1,2})?[A-Za-z0-9_-]{16,40}(?:[ \t]{1,2}[A-Za-z0-9])?)[ \t\u3000]{0,2}$/;
const WRAPPED_TOKEN_MIN_LINES_WITH_URL_CONTEXT = 3;
const WRAPPED_TOKEN_MIN_LINES = 6;
const URL_CONTEXT = /https?|www\.|:\/\//i;
const WRAPPED_TOKEN_MIN_LENGTH = 60;
const WRAPPED_TOKEN_MIN_ENTROPY = 4.5;
const WRAPPED_TOKEN_MIN_RANDOM_SHARE = 0.2;
const PREFIXED_KEY_PATTERN = /(?<![A-Za-z0-9])(?:sk-proj-[A-Za-z0-9_-]{16,}|sk-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{20,}|AKIA[A-Z0-9]{16})(?![A-Za-z0-9])/g;
const SEPARATED_PREFIXED_KEY_PATTERN = new RegExp(`(?<![A-Za-z0-9])(?:s${BOUNDED_SEPARATOR}k${BOUNDED_SEPARATOR}-${BOUNDED_SEPARATOR}(?:p${BOUNDED_SEPARATOR}r${BOUNDED_SEPARATOR}o${BOUNDED_SEPARATOR}j${BOUNDED_SEPARATOR}-${BOUNDED_SEPARATOR})?(?:[A-Za-z0-9_]${BOUNDED_SEPARATOR}){15,63}[A-Za-z0-9_]|g${BOUNDED_SEPARATOR}h${BOUNDED_SEPARATOR}p${BOUNDED_SEPARATOR}_${BOUNDED_SEPARATOR}(?:[A-Za-z0-9]${BOUNDED_SEPARATOR}){19,63}[A-Za-z0-9]|A${BOUNDED_SEPARATOR}K${BOUNDED_SEPARATOR}I${BOUNDED_SEPARATOR}A${BOUNDED_SEPARATOR}(?:[A-Z0-9]${BOUNDED_SEPARATOR}){15}[A-Z0-9])(?!${BOUNDED_SEPARATOR}[A-Za-z0-9])`, 'g');
const SECRET_LABEL_PATTERN = /(?:API[_ -]?KEY|API[ \t\u3000]{0,2}金鑰|密鑰|secret|token)[ \t\u3000]{0,2}[=:：][ \t\u3000]{0,2}/gi;
const SECRET_VALUE_CHARACTER = /[A-Za-z0-9_~+/\-=]/;
const GAP_CHARACTER = /[ \t\u3000.\-]/;
const SECRET_MIN_ELEMENTS = 16;
const SECRET_MAX_ELEMENTS = 64;
const GAP_MAX_CHARACTERS = 3;
const SECRET_MAX_SPAN = SECRET_MAX_ELEMENTS * (1 + 2 * GAP_MAX_CHARACTERS + 2) + 1;
const UNREACHED = -1;
const fewest = new Int16Array(SECRET_MAX_SPAN + 1);
const most = new Int16Array(SECRET_MAX_SPAN + 1);

const isValueCharacter = (text: string, index: number): boolean => SECRET_VALUE_CHARACTER.test(text[index] ?? '');

/** The positions where a separator that starts at `from` can end: up to three blank, dot or dash characters, then optionally one line break and up to three more. */
function gapEnds(text: string, from: number): number[] {
  const ends: number[] = [];
  const reachAfterLineBreak = (at: number): void => {
    for (let count = 0; ; count += 1) {
      ends.push(at + count);
      if (count === GAP_MAX_CHARACTERS || !GAP_CHARACTER.test(text[at + count] ?? '')) break;
    }
  };
  for (let count = 0; ; count += 1) {
    const at = from + count;
    ends.push(at);
    const lineBreak = text.startsWith('\r\n', at) ? 2 : text[at] === '\n' ? 1 : 0;
    if (lineBreak > 0) reachAfterLineBreak(at + lineBreak);
    if (count === GAP_MAX_CHARACTERS || !GAP_CHARACTER.test(text[at] ?? '')) break;
  }
  return ends;
}

/**
 * The end of a value written as `V (SEP V){15,63}` that cannot be extended by one more `SEP V`, where V is a value
 * character (a dash included) and SEP is up to three blank, dot or dash characters around at most one line break.
 * A dash can be a value or part of a gap, so the scan keeps the fewest and the most values each end can hold, and
 * does so in one forward pass over at most a few hundred characters instead of trying every reading.
 */
function separatedSecretEnd(text: string, start: number): number | undefined {
  if (!isValueCharacter(text, start)) return undefined;
  const limit = Math.min(text.length - start, SECRET_MAX_SPAN);
  fewest.fill(UNREACHED, 0, limit + 1);
  most.fill(UNREACHED, 0, limit + 1);
  fewest[1] = 1;
  most[1] = 1;
  let best: number | undefined;
  for (let end = 1; end <= limit; end += 1) {
    const low = fewest[end] ?? UNREACHED;
    if (low === UNREACHED) continue;
    const high = most[end] ?? UNREACHED;
    let extendable = false;
    for (const gapEnd of gapEnds(text, start + end)) {
      if (!isValueCharacter(text, gapEnd)) continue;
      extendable = true;
      const next = gapEnd + 1 - start;
      if (low + 1 > SECRET_MAX_ELEMENTS || next > limit) continue;
      const known = fewest[next] ?? UNREACHED;
      fewest[next] = known === UNREACHED ? low + 1 : Math.min(known, low + 1);
      most[next] = Math.max(most[next] ?? UNREACHED, Math.min(high + 1, SECRET_MAX_ELEMENTS));
    }
    if (!extendable && high >= SECRET_MIN_ELEMENTS) best = end;
  }
  return best === undefined ? undefined : start + best;
}

function forEachSeparatedSecret(text: string, visit: (value: string, start: number, end: number) => void): void {
  SECRET_LABEL_PATTERN.lastIndex = 0;
  let label: RegExpExecArray | null;
  while ((label = SECRET_LABEL_PATTERN.exec(text)) !== null) {
    const start = label.index + label[0].length;
    const end = separatedSecretEnd(text, start);
    if (end === undefined) continue;
    visit(text.slice(start, end), start, end);
    SECRET_LABEL_PATTERN.lastIndex = end;
  }
}
const BEARER_PATTERN = /Bearer(?:[ \t\u3000]{1,2}|[ \t\u3000]{0,2}\r?\n[ \t\u3000]{0,2})([A-Za-z0-9._~+/=-]{20,})/gid;
const LABELED_SECRET_PATTERN = new RegExp(`(?:API[_ -]?KEY|API${BOUNDED_LABEL_GAP}金鑰|密鑰|secret|token)${labelValueGap('[=:：]')}([A-Za-z0-9._~+/=-]{32,})`, 'gid');
const KNOWN_KEY_FORMAT = /^(?:sk-(?:proj-)?[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|AKIA[A-Z0-9]{16})$/;
const LONG_TOKEN_PATTERN = /(?<![A-Za-z0-9._~+/=-])(?=[A-Za-z0-9._~+/=-]{32,}(?![A-Za-z0-9._~+/=-]))(?=[A-Za-z0-9._~+/=-]*[A-Za-z])(?=[A-Za-z0-9._~+/=-]*\d)[A-Za-z0-9._~+/=-]{32,}/g;

function shannonEntropy(value: string): number {
  const frequencies = new Map<string, number>();
  for (const char of value) frequencies.set(char, (frequencies.get(char) ?? 0) + 1);
  let entropy = 0;
  for (const count of frequencies.values()) {
    const probability = count / value.length;
    entropy -= probability * Math.log2(probability);
  }
  return entropy;
}

/** Random tokens mix in digits and capitals inside a word; slugs and prose keep capitals at word starts and rarely hold digits. */
function looksRandom(token: string): boolean {
  const randomMarks = (token.match(/\d|(?<=[a-z0-9])[A-Z]/g) ?? []).length;
  return randomMarks / token.length >= WRAPPED_TOKEN_MIN_RANDOM_SHARE && shannonEntropy(token) >= WRAPPED_TOKEN_MIN_ENTROPY;
}

/** A long URL that OCR wrapped over many lines: no line reaches the long-token length, but the joined run is one random token. A short run counts only beside URL words; without them a column of random identifiers looks the same. */
function detectWrappedTokens(text: string): Candidate[] {
  const found: Candidate[] = [];
  let run: { start: number; end: number; token: string; count: number; hasUrlContext: boolean } | undefined;
  let previousLine = '';
  const flush = (): void => {
    const minimumLines = run?.hasUrlContext ? WRAPPED_TOKEN_MIN_LINES_WITH_URL_CONTEXT : WRAPPED_TOKEN_MIN_LINES;
    if (run && run.count >= minimumLines && run.token.length >= WRAPPED_TOKEN_MIN_LENGTH && looksRandom(run.token)) {
      found.push(candidate('apiKey', run.start, run.end, 0.6, '連續多行無空白的隨機英數字串；換行的長網址或權杖，低信心遮蔽', 'loose'));
    }
    run = undefined;
  };
  for (const line of splitLines(text)) {
    const match = WRAPPED_TOKEN_LINE.exec(line.text);
    if (!match) {
      flush();
      previousLine = line.text;
      continue;
    }
    const content = match[1] ?? '';
    const contentStart = line.start + line.text.indexOf(content);
    const token = content.replace(/[ \t]/g, '');
    run = run
      ? { ...run, end: contentStart + content.length, token: run.token + token, count: run.count + 1 }
      : { start: contentStart, end: contentStart + content.length, token, count: 1, hasUrlContext: URL_CONTEXT.test(previousLine) || URL_CONTEXT.test(content) };
    previousLine = line.text;
  }
  flush();
  return found;
}

/** A value with lowercase letters is a code only when it is mostly random: a long lowercase word with one digit is prose such as `version2`. */
function codeConfidence(value: string): number {
  const digits = (value.match(/\d/g) ?? []).length;
  if (!/[a-z]/.test(value)) return 0.9;
  return digits >= MIN_DIGITS_WITH_LOWERCASE && !LOWERCASE_RUN.test(value) ? 0.9 : 0.7;
}

function detectCodeAboveLabel(text: string): Candidate[] {
  const found: Candidate[] = [];
  const lines = splitLines(text);
  lines.forEach((line, index) => {
    const next = lines[index + 1];
    if (!next || !STRONG_LABEL_LINE.test(next.text)) return;
    const match = CODE_VALUE_LINE.exec(line.text);
    const range = match?.indices?.[1];
    const value = match?.[1];
    if (!range || !value || !(/\d/.test(value) || OCR_CONFUSED_CODE.test(value))) return;
    found.push(candidate('smsCode', line.start + range[0], line.start + range[1], 0.85, '英文驗證碼標籤正上方一行的全大寫英數值', 'context'));
  });
  return found;
}

export function detectSecrets(text: string): Candidate[] {
  const found: Candidate[] = [];
  forEachCapture(text, SMS_CODE_PATTERN, 40, (_value, start, end) => {
    found.push(candidate('smsCode', start, end, 0.9, '驗證碼標籤後的 4–8 碼英數', 'context'));
  });
  for (const pattern of [ENGLISH_CODE_PATTERN, BARE_AUTHORIZATION_PATTERN]) {
    forEachCapture(text, pattern, 40, (value, start, end) => {
      if (pattern === BARE_AUTHORIZATION_PATTERN && (!/\d/.test(value) || !/[A-Za-z]/.test(value))) return;
      if (!/\d/.test(value) && !OCR_CONFUSED_CODE.test(value)) return;
      const confidence = codeConfidence(value);
      found.push(candidate('smsCode', start, end, confidence, '英文驗證／授權／存取碼標籤後的英數值', confidence >= 0.9 ? 'context' : 'loose'));
    });
  }
  found.push(...detectCodeAboveLabel(text));
  forEachMatch(text, PREFIXED_KEY_PATTERN, (match) => {
    found.push(candidate('apiKey', match.index, match.index + match[0].length, 0.98, '已知 API 金鑰前綴與長度', 'context'));
  });
  forEachMatch(text, SEPARATED_PREFIXED_KEY_PATTERN, (match) => {
    if (!hasBoundedSeparators(match[0], 256)) return;
    if (!KNOWN_KEY_FORMAT.test(match[0].replace(/[\s.]/g, ''))) return;
    found.push(candidate('apiKey', match.index, match.index + match[0].length, 0.97, '已知 API 金鑰前綴；容許 OCR 分隔', 'context'));
  });
  forEachSeparatedSecret(text, (value, start, end) => {
    if (!hasBoundedSeparators(value, 256)) return;
    const normalized = value.replace(/[\s.]/g, '');
    if (!KNOWN_KEY_FORMAT.test(normalized) && (normalized.length < 32 || shannonEntropy(normalized) < 3.5)) return;
    found.push(candidate('apiKey', start, end, 0.9, '密鑰標籤後的分隔權杖', 'context'));
  });
  forEachCapture(text, BEARER_PATTERN, undefined, (_value, start, end) => {
    found.push(candidate('apiKey', start, end, 0.95, 'Bearer 憑證後的長字串', 'context'));
  });
  forEachCapture(text, LABELED_SECRET_PATTERN, undefined, (value, start, end) => {
    if (shannonEntropy(value) < 3.5) return;
    found.push(candidate('apiKey', start, end, 0.88, '密鑰標籤後的 32+ 字元高熵字串', 'context'));
  });
  forEachMatch(text, LONG_TOKEN_PATTERN, (match) => {
    if (shannonEntropy(match[0]) < 4) return;
    found.push(candidate('apiKey', match.index, match.index + match[0].length, 0.62, '未標籤的 32+ 字元高熵權杖；低信心遮蔽', 'loose'));
  });
  found.push(...detectWrappedTokens(text));
  return found;
}
