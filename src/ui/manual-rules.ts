interface TextRange {
  start: number;
  end: number;
}

export type ManualCategory = 'name' | 'address' | 'bankAccount' | 'phone' | 'other';

/** The category is the type the output tag is printed with, so it says what was masked. */
export const MANUAL_CATEGORIES: readonly { value: ManualCategory; choice: string }[] = [
  { value: 'name', choice: '姓名' },
  { value: 'address', choice: '地址' },
  { value: 'bankAccount', choice: '帳號或卡號' },
  { value: 'phone', choice: '電話' },
  { value: 'other', choice: '其他' },
];

export const MAX_MANUAL_RULES = 50;
export const MAX_MANUAL_RULE_LENGTH = 2000;

export type RuleRejection = 'empty' | 'too-long' | 'duplicate' | 'limit';
export type RuleFromSelection = { ok: true; rule: string } | { ok: false; reason: 'empty' | 'too-long' };

export interface ManualScan {
  counts: number[];
  ranges: TextRange[];
}

const isHighSurrogate = (unit: number): boolean => unit >= 0xd800 && unit <= 0xdbff;
const isLowSurrogate = (unit: number): boolean => unit >= 0xdc00 && unit <= 0xdfff;

/** Turns a textarea selection into a rule: whole code points, no edge whitespace, bounded length. */
export function ruleFromSelection(text: string, start: number, end: number): RuleFromSelection {
  let from = Math.max(0, Math.min(start, end));
  let to = Math.min(text.length, Math.max(start, end));
  if (isLowSurrogate(text.charCodeAt(from)) && isHighSurrogate(text.charCodeAt(from - 1))) from -= 1;
  if (isHighSurrogate(text.charCodeAt(to - 1)) && isLowSurrogate(text.charCodeAt(to))) to += 1;
  const rule = text.slice(from, to).trim();
  if (rule === '') return { ok: false, reason: 'empty' };
  if (rule.length > MAX_MANUAL_RULE_LENGTH) return { ok: false, reason: 'too-long' };
  return { ok: true, rule };
}

interface Automaton {
  next: Map<number, number>[];
  fail: number[];
  rule: number[];
  suffixRule: number[];
}

function buildAutomaton(rules: readonly string[]): Automaton {
  const next: Map<number, number>[] = [new Map()];
  const rule = [-1];
  rules.forEach((pattern, index) => {
    let node = 0;
    for (let offset = 0; offset < pattern.length; offset += 1) {
      const unit = pattern.charCodeAt(offset);
      let child = next[node]!.get(unit);
      if (child === undefined) {
        child = next.length;
        next.push(new Map());
        rule.push(-1);
        next[node]!.set(unit, child);
      }
      node = child;
    }
    rule[node] = index;
  });
  const fail = new Array<number>(next.length).fill(0);
  const suffixRule = new Array<number>(next.length).fill(0);
  const queue = [...next[0]!.values()];
  for (let head = 0; head < queue.length; head += 1) {
    const node = queue[head]!;
    for (const [unit, child] of next[node]!) {
      let link = fail[node]!;
      while (link !== 0 && !next[link]!.has(unit)) link = fail[link]!;
      const target = next[link]!.get(unit) ?? 0;
      fail[child] = target;
      suffixRule[child] = rule[target]! >= 0 ? target : suffixRule[target]!;
      queue.push(child);
    }
  }
  return { next, fail, rule, suffixRule };
}

/**
 * Finds every occurrence of every rule in one pass (Aho-Corasick), so the cost is
 * linear in the text plus the matches. `counts` are non-overlapping occurrences per
 * rule; `ranges` is the union of all occurrences, with overlapping or touching ones
 * merged, so the work and memory never grow with the number of matches.
 */
export function scanManualRules(text: string, rules: readonly string[]): ManualScan {
  const counts = new Array<number>(rules.length).fill(0);
  const ranges: TextRange[] = [];
  if (rules.length === 0 || text === '') return { counts, ranges };
  const { next, fail, rule, suffixRule } = buildAutomaton(rules);
  const lastEnd = new Array<number>(rules.length).fill(0);
  let state = 0;
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    while (state !== 0 && !next[state]!.has(unit)) state = fail[state]!;
    state = next[state]!.get(unit) ?? 0;
    for (let node = rule[state]! >= 0 ? state : suffixRule[state]!; node !== 0; node = suffixRule[node]!) {
      const matched = rule[node]!;
      const start = index + 1 - rules[matched]!.length;
      if (start >= lastEnd[matched]!) {
        counts[matched] = counts[matched]! + 1;
        lastEnd[matched] = index + 1;
      }
      let mergedStart = start;
      while (ranges.length > 0 && mergedStart <= ranges[ranges.length - 1]!.end) {
        mergedStart = Math.min(mergedStart, ranges.pop()!.start);
      }
      ranges.push({ start: mergedStart, end: index + 1 });
    }
  }
  return { counts, ranges };
}
