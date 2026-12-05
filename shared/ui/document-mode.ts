import { assessDocument, type DocumentGuess } from '../core/detectors/document-evidence.ts';
import { buildOcrDocument } from '../core/ocr/geometry.ts';
import type { OcrResult } from '../core/ocr/types.ts';

export type SwitchedDocument = DocumentGuess;

const NOUN: Readonly<Record<SwitchedDocument, string>> = {
  idCard: '身分證',
  nhiCard: '健保卡',
  driverLicense: '駕照',
  residentCard: '居留證',
  passport: '護照',
  householdRegister: '戶籍謄本或戶口名簿',
  postPassbook: '郵政存簿',
  foreignId: '英文證件（駕照、身分證或居留證）',
  idCardBack: '身分證背面',
  creditCard: '信用卡',
  idLayout: '帶身分證字號與生日的證件',
  internationalPermit: '國際駕照',
};

export interface ModeState {
  /** The 證件模式 checkbox is ticked. */
  on: boolean;
  /** The user ticked or unticked the checkbox for this image, so the app does not decide again. */
  userChose: boolean;
}

export type DocumentAdvice = { action: 'switch' | 'suggest'; document: SwitchedDocument };

/**
 * What to tell the user about 證件模式 for this OCR result. `switch` needs two independent document
 * features close together; a single title word or a lone ID-shaped line only earns `suggest`.
 * Null when the mode is already on or the user already decided for this image.
 */
export function documentAdvice(result: OcrResult, state: ModeState): DocumentAdvice | null {
  if (state.on || state.userChose) return null;
  const { confirmed, suspected } = assessDocument(buildOcrDocument(result.lines).text);
  if (confirmed) return { action: 'switch', document: confirmed };
  return suspected ? { action: 'suggest', document: suspected } : null;
}

export const documentModeNote = (document: SwitchedDocument): string =>
  `看起來是${NOUN[document]}，已自動開啟證件模式（整張圖的文字區全遮）；不需要請取消勾選。`;

export const documentModeSuggestion = (document: SwitchedDocument): string =>
  `看起來可能是${NOUN[document]}；若是證件，建議勾選證件模式，把整張圖的文字區全遮。`;

/** The 證件模式 choice of the image on screen; each image keeps its own with its boxes. */
export class DocumentModeState {
  private state: ModeState = { on: false, userChose: false };

  get current(): ModeState {
    return { ...this.state };
  }

  chose(on: boolean): void {
    this.state = { on, userChose: true };
  }

  switchedOn(): void {
    this.state = { on: true, userChose: this.state.userChose };
  }

  snapshot(): ModeState {
    return { ...this.state };
  }

  load(saved: ModeState | null): void {
    this.state = saved ? { ...saved } : { on: false, userChose: false };
  }
}
