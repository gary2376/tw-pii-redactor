export type TextMaskStyle = 'tag' | 'block';

export interface MaskSpan {
  start: number;
  end: number;
  type: string;
  selected: boolean;
  manual?: boolean;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ManualBox extends Box {
  id: number;
  source: 'manual';
  enabled: boolean;
}

export interface AutomaticBox extends Box {
  id: number;
  source: 'automatic';
  type: string;
  confidence: number;
  detectedBy: 'rule' | 'face';
  enabled: boolean;
  text: string;
}

export type IdentifiedBox = ManualBox | AutomaticBox;

export interface Size {
  width: number;
  height: number;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

/**
 * Applies selected spans to the original string using UTF-16 offsets. Overlapping
 * spans become one masked range (the union), labelled by the first automatic span
 * in it (a user-added span only when no automatic one is there), so a masked range never shrinks when another span is added.
 */
export function maskTextBySpans(
  raw: string,
  spans: readonly MaskSpan[],
  style: TextMaskStyle,
  labelForType: (type: string) => string = (type) => type,
): string {
  const ordered = spans
    .filter((span) => span.selected && span.start >= 0 && span.end > span.start && span.start < raw.length)
    .map((span) => ({ ...span, end: Math.min(span.end, raw.length) }))
    .sort((left, right) => left.start - right.start || right.end - left.end);

  let result = '';
  let cursor = 0;
  let index = 0;
  while (index < ordered.length) {
    const first = ordered[index]!;
    let end = first.end;
    let labelled = first;
    let next = index + 1;
    while (next < ordered.length && ordered[next]!.start < end) {
      if (labelled.manual && !ordered[next]!.manual) labelled = ordered[next]!;
      end = Math.max(end, ordered[next]!.end);
      next += 1;
    }
    result += raw.slice(cursor, first.start);
    result += style === 'tag' ? `[${labelForType(labelled.type)}]` : '█'.repeat(Array.from(raw.slice(first.start, end)).length);
    cursor = end;
    index = next;
  }
  return result + raw.slice(cursor);
}

/** Maps a rectangle from displayed CSS pixels to source-image pixels. */
export function displayRectToImageBox(
  rect: Box,
  displayed: Size,
  image: Size,
): Box {
  if (displayed.width <= 0 || displayed.height <= 0 || image.width <= 0 || image.height <= 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }

  const left = clamp(Math.min(rect.x, rect.x + rect.width), 0, displayed.width);
  const top = clamp(Math.min(rect.y, rect.y + rect.height), 0, displayed.height);
  const right = clamp(Math.max(rect.x, rect.x + rect.width), 0, displayed.width);
  const bottom = clamp(Math.max(rect.y, rect.y + rect.height), 0, displayed.height);
  const imageLeft = Math.floor(left * image.width / displayed.width);
  const imageTop = Math.floor(top * image.height / displayed.height);
  const imageRight = Math.ceil(right * image.width / displayed.width);
  const imageBottom = Math.ceil(bottom * image.height / displayed.height);

  return {
    x: imageLeft,
    y: imageTop,
    width: Math.max(0, imageRight - imageLeft),
    height: Math.max(0, imageBottom - imageTop),
  };
}

export function scaleBox(box: Box, from: Size, to: Size): Box {
  return displayRectToImageBox(box, from, to);
}
