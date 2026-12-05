import type { Span } from '../core/detectors/types.ts';
import {
  MANUAL_CATEGORIES,
  MAX_MANUAL_RULES,
  ruleFromSelection,
  scanManualRules,
  type ManualCategory,
  type RuleRejection,
} from './manual-rules.ts';
import { maskTextBySpans, type MaskSpan, type TextMaskStyle } from './mask.ts';

export const PENDING_PREVIEW = '新預覽尚未完成，請等待偵測。';

export interface DetectionRequest {
  id: number;
  text: string;
}

export interface DetectionResponse extends DetectionRequest {
  spans?: Span[];
  error?: string;
}

export interface DetectionWorker {
  postMessage(request: DetectionRequest): void;
  addEventListener(type: 'message', listener: (event: MessageEvent<DetectionResponse>) => void): void;
  addEventListener(type: 'error' | 'messageerror', listener: () => void): void;
  terminate(): void;
}

/** `timeout`: the worker was stuck and has been replaced. `unavailable`: no worker could be started. */
export type DetectionFailure = 'timeout' | 'unavailable';

export const DETECTION_BASE_MS = 3_000;
export const DETECTION_MS_PER_CHAR = 0.2;
export const DETECTION_MAX_MS = 30_000;

/** Silence limit for one detection: about 30 times the slowest honest run measured, capped so a hang never waits long. */
export const detectionBudget = (length: number): number => Math.min(DETECTION_MAX_MS, DETECTION_BASE_MS + length * DETECTION_MS_PER_CHAR);

export interface ManualRule {
  text: string;
  category: ManualCategory;
  selected: boolean;
}

export type AddManualResult = { ok: true; rule: string } | { ok: false; reason: RuleRejection };

interface TextSnapshot {
  selected: boolean[];
  manual: ManualRule[];
  style: TextMaskStyle;
}

const spanKey = (span: Span): string => `${span.start}:${span.end}:${span.type}`;

export class TextDetectionState {
  text = '';
  spans: Span[] = [];
  private ruleSpans: Span[] = [];
  selected: boolean[] = [];
  style: TextMaskStyle = 'tag';
  status: 'idle' | 'pending' | 'ready' | 'error' | 'timeout' | 'unavailable' = 'idle';
  error = '';
  private requestId = 0;
  private undoStack: TextSnapshot[] = [];
  private redoStack: TextSnapshot[] = [];
  private manual: ManualRule[] = [];
  private counts: number[] | null = null;

  get manualRules(): readonly ManualRule[] {
    return this.manual;
  }

  invalidate(text: string): DetectionRequest | null {
    this.text = text;
    this.requestId += 1;
    this.ruleSpans = [];
    this.spans = [];
    this.selected = [];
    this.undoStack = [];
    this.redoStack = [];
    this.error = '';
    this.counts = null;
    if (!text) this.manual = [];
    this.status = text ? 'pending' : 'idle';
    return text ? { id: this.requestId, text } : null;
  }

  accept(response: DetectionResponse): boolean {
    if (response.id !== this.requestId || response.text !== this.text || this.status !== 'pending') return false;
    if (response.error) {
      this.status = 'error';
      this.error = response.error;
      return true;
    }
    this.ruleSpans = response.spans ?? [];
    this.rebuildSpans();
    this.status = 'ready';
    return true;
  }

  fail(id: number, kind: DetectionFailure): boolean {
    if (id !== this.requestId || this.status !== 'pending') return false;
    this.status = kind;
    return true;
  }

  private rebuildSpans(): void {
    const previous = new Map(this.spans.map((span, index) => [spanKey(span), this.selected[index] ?? true]));
    this.spans = this.ruleSpans;
    this.selected = this.spans.map((span) => previous.get(spanKey(span)) ?? true);
    this.undoStack = [];
    this.redoStack = [];
  }

  get canUseResults(): boolean {
    return this.status === 'ready';
  }

  get failed(): boolean {
    return this.status === 'timeout' || this.status === 'unavailable';
  }

  /** A switched-on manual rule that occurs in the current text, so a failed detection still has something to mask. */
  get hasMatchingManualRule(): boolean {
    const counts = this.manualCounts();
    return this.manual.some((rule, index) => rule.selected && (counts[index] ?? 0) > 0);
  }

  downgradeToUnavailable(): boolean {
    if (this.status !== 'timeout') return false;
    this.status = 'unavailable';
    return true;
  }

  /** The text can be masked: detection finished, or it failed and at least one manual rule is switched on. */
  get canUseOutput(): boolean {
    return this.canUseResults || (this.failed && this.hasMatchingManualRule);
  }

  get canUndo(): boolean {
    return (this.canUseResults || this.failed) && this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return (this.canUseResults || this.failed) && this.redoStack.length > 0;
  }

  setStyle(style: TextMaskStyle): boolean {
    if (!this.canUseOutput || style === this.style) return false;
    this.snapshot();
    this.style = style;
    return true;
  }

  setSelected(index: number, selected: boolean): boolean {
    if (!this.canUseResults || !this.spans[index] || this.selected[index] === selected) return false;
    this.snapshot();
    this.selected[index] = selected;
    return true;
  }

  undo(): boolean {
    if (!this.canUseResults && !this.failed) return false;
    const previous = this.undoStack.pop();
    if (!previous) return false;
    this.redoStack.push(this.current());
    this.restore(previous);
    return true;
  }

  redo(): boolean {
    if (!this.canUseResults && !this.failed) return false;
    const next = this.redoStack.pop();
    if (!next) return false;
    this.undoStack.push(this.current());
    this.restore(next);
    return true;
  }

  /** Adds the selected string as a rule that masks every occurrence in the text. Rules are held in memory only. */
  addManualRule(start: number, end: number, category: ManualCategory = 'other'): AddManualResult {
    const selection = ruleFromSelection(this.text, start, end);
    if (!selection.ok) return selection;
    if (this.manual.some((rule) => rule.text === selection.rule)) return { ok: false, reason: 'duplicate' };
    if (this.manual.length >= MAX_MANUAL_RULES) return { ok: false, reason: 'limit' };
    this.snapshot();
    this.manual = [...this.manual, { text: selection.rule, category, selected: true }];
    this.counts = null;
    return { ok: true, rule: selection.rule };
  }

  removeManualRule(index: number): boolean {
    if (!this.manual[index]) return false;
    this.snapshot();
    this.manual = this.manual.filter((_, position) => position !== index);
    this.counts = null;
    return true;
  }

  setManualSelected(index: number, selected: boolean): boolean {
    const rule = this.manual[index];
    if (!rule || rule.selected === selected) return false;
    this.snapshot();
    this.manual = this.manual.map((item, position) => (position === index ? { ...item, selected } : item));
    return true;
  }

  /** Non-overlapping occurrences of each rule in the current text, in rule order. */
  manualCounts(): number[] {
    this.counts ??= scanManualRules(this.text, this.manual.map((rule) => rule.text)).counts;
    return this.counts;
  }

  maskedText(labelForType?: (type: string) => string): string | null {
    if (!this.canUseOutput) return null;
    const automatic: MaskSpan[] = this.spans.map((span, index) => ({ ...span, selected: this.selected[index] ?? false }));
    const manual: MaskSpan[] = MANUAL_CATEGORIES.flatMap(({ value }) => {
      const rules = this.manual.filter((rule) => rule.selected && rule.category === value).map((rule) => rule.text);
      return scanManualRules(this.text, rules).ranges.map((range) => ({ ...range, type: value, selected: true, manual: true }));
    });
    return maskTextBySpans(this.text, [...automatic, ...manual], this.style, labelForType);
  }

  private current(): TextSnapshot {
    return { selected: [...this.selected], manual: this.manual, style: this.style };
  }

  private restore(snapshot: TextSnapshot): void {
    this.selected = snapshot.selected;
    this.manual = snapshot.manual;
    this.counts = null;
    this.style = snapshot.style;
  }

  private snapshot(): void {
    this.redoStack = [];
    this.undoStack.push(this.current());
    if (this.undoStack.length > 50) this.undoStack.shift();
  }
}

export class TextDetectionController {
  readonly state = new TextDetectionState();
  private worker: DetectionWorker | undefined;
  private inFlight: DetectionRequest | undefined;
  private restarted: DetectionWorker | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private watchdog: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly createWorker: () => DetectionWorker,
    private readonly onAcceptedResponse: (response: DetectionResponse) => void,
    private readonly onFailure: (kind: DetectionFailure) => void,
  ) {
    this.worker = this.trySpawn();
  }

  queue(text: string): DetectionRequest | null {
    clearTimeout(this.timer);
    if (this.inFlight) this.discardWorker();
    const request = this.state.invalidate(text);
    if (request) {
      this.timer = setTimeout(() => this.send(request), text.length >= 100_000 ? 400 : 220);
    }
    return request;
  }

  private trySpawn(): DetectionWorker | undefined {
    let worker: DetectionWorker;
    try {
      worker = this.createWorker();
    } catch {
      return undefined;
    }
    worker.addEventListener('message', (event) => {
      if (worker !== this.worker || !this.state.accept(event.data)) return;
      this.settle();
      this.onAcceptedResponse(event.data);
    });
    const crashed = (): void => {
      if (worker !== this.worker) return;
      const request = this.inFlight;
      const wasRestartClaim = worker === this.restarted;
      this.discardWorker();
      if (request && this.state.fail(request.id, 'unavailable')) this.onFailure('unavailable');
      else if (wasRestartClaim && this.state.downgradeToUnavailable()) this.onFailure('unavailable');
    };
    worker.addEventListener('error', crashed);
    worker.addEventListener('messageerror', crashed);
    return worker;
  }

  private settle(): void {
    clearTimeout(this.watchdog);
    this.inFlight = undefined;
  }

  /** Stops the worker and, when a job was running, forgets it; the next request starts a new worker. */
  private discardWorker(): void {
    this.settle();
    this.worker?.terminate();
    this.worker = undefined;
  }

  private send(request: DetectionRequest): void {
    this.worker ??= this.trySpawn();
    if (!this.worker) {
      if (this.state.fail(request.id, 'unavailable')) this.onFailure('unavailable');
      return;
    }
    this.restarted = undefined;
    this.inFlight = request;
    this.watchdog = setTimeout(() => this.expire(request), detectionBudget(request.text.length));
    this.worker.postMessage(request);
  }

  private expire(request: DetectionRequest): void {
    this.discardWorker();
    this.worker = this.trySpawn();
    const kind = this.worker ? 'timeout' : 'unavailable';
    if (!this.state.fail(request.id, kind)) return;
    this.restarted = this.worker;
    this.onFailure(kind);
  }
}
