import type { ConsentGrant } from './consent.ts';

/** 交給工作區的內容。只放在 background 的記憶體，取走即刪。 */
export type Handoff = { kind: 'text'; text: string } | { kind: 'image'; dataUrl: string };

export type Message =
  | { kind: 'capture'; tabId: number; windowId: number }
  | { kind: 'open'; handoff?: Handoff }
  | { kind: 'take'; id: string };

export interface Reply {
  ok: boolean;
  error?: string;
  handoff?: Handoff;
}

export interface ShowCard {
  kind: 'show-card';
  fallbackText: string;
  grant: ConsentGrant;
}


export const CAPTURE_RETRY_MESSAGE = '分頁或頁面已變更，請回到要截圖的頁面重試。';
