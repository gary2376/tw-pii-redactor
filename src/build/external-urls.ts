const W3C_NAMESPACE = 'http://www.w3.org/';

/**
 * Lists absolute, protocol-relative and string-concatenated external URLs. This is
 * a build-time tripwire, not a parser: the CSP stays the runtime defense.
 */
export function externalUrls(source: string, allowedUrl?: string): string[] {
  const text = source
    .replace(/\/\*[\s\S]*?\*\//g, allowedUrl ? ' ' : '')
    .replace(/(^|\s)\/\/[^\n\r]*/g, '$1')
    .replace(/["'`]\s*\+\s*["'`]/g, '');
  const absolute = [...text.matchAll(/https?:\/\/[^\s"'`<>)]+/g)].flatMap((match) => {
    const url = match[0];
    const quote = text[match.index - 1];
    // 只放行完整的字串，避免把含右括號等字元的網址截短後當成例外。
    if (url === allowedUrl && (quote === '"' || quote === "'" || quote === '`') && text[match.index + url.length] === quote) return [];
    return [url];
  });
  const protocolRelative = [...text.matchAll(/["'`(=,]\s*(\/\/[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9-]+)+[^\s"'`<>)]*)/gi)]
    .map((match) => match[1] ?? '');
  return [...absolute, ...protocolRelative].filter((url) => !url.startsWith(W3C_NAMESPACE));
}
