import type { Candidate } from './types.ts';
import { candidate } from './utils.ts';

const MAX_LOCAL_LENGTH = 64;
const MAX_EMAIL_LENGTH = 254;

function isAsciiAlphaNumeric(code: number): boolean {
  return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isLocalCharacter(code: number): boolean {
  return isAsciiAlphaNumeric(code) || ".!#$%&'*+/=?^_`{|}~-".includes(String.fromCharCode(code));
}

function isDomainCharacter(code: number): boolean {
  return isAsciiAlphaNumeric(code) || code === 45 || code === 46;
}

function emailRangeAt(text: string, at: number): [number, number] | undefined {
  let start = at;
  while (start > 0 && at - start < MAX_LOCAL_LENGTH && isLocalCharacter(text.charCodeAt(start - 1))) start -= 1;
  if (start === at || (start > 0 && isLocalCharacter(text.charCodeAt(start - 1)))) return undefined;

  const maximumDomainLength = MAX_EMAIL_LENGTH - (at - start) - 1;
  let end = at + 1;
  while (end < text.length && end - at - 1 < maximumDomainLength && isDomainCharacter(text.charCodeAt(end))) end += 1;
  let tail = end;
  while (text.charCodeAt(tail) === 46) tail += 1;
  if (tail < text.length && isDomainCharacter(text.charCodeAt(tail))) return undefined;
  while (end > at + 1 && text.charCodeAt(end - 1) === 46) end -= 1;

  const domain = text.slice(at + 1, end);
  const labels = domain.split('.');
  if (labels.length < 2 || labels.some((label) => label.length === 0 || label.length > 63)) return undefined;
  return [start, end];
}

export function detectEmails(text: string): Candidate[] {
  const found: Candidate[] = [];
  let searchFrom = 0;
  while (searchFrom < text.length) {
    const at = text.indexOf('@', searchFrom);
    if (at < 0) break;
    const range = emailRangeAt(text, at);
    if (range) found.push(candidate('email', range[0], range[1], 0.98, '電子郵件位址格式', 'loose'));
    searchFrom = at + 1;
  }
  return found;
}
