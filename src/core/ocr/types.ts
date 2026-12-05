export interface OcrBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OcrCharacter {
  char: string;
  /** UTF-16 offsets within the containing OCR line. */
  start: number;
  end: number;
  box: OcrBox;
}

export interface OcrLine {
  text: string;
  box: OcrBox;
  confidence: number;
  chars: OcrCharacter[];
  /** Recovered from a turned copy of the image: `box` is the bounding rectangle of a tilted line, not a text row. */
  rotated?: boolean;
  /** An absorbed guess extended beyond the recovered line; its pixels need the whole box. */
  coverWholeLine?: boolean;
}

export interface OcrResult {
  lines: OcrLine[];
  width: number;
  height: number;
  /** An OCR extra pass failed, leaving the successful readings available for review. */
  partial?: boolean;
  /** Rectangles, in the pixels of this result, of small licence cards found inside a larger page. */
  cards?: OcrBox[];
}

export type OcrProgress = '正在載入本機辨識模型（約 21 MB）…' | '正在辨識圖片文字…' | '傾斜文字救援失敗，已保留第一遍辨識結果。';
