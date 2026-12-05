/** The types the evaluation corpora annotate: the generator, the schema and the annotation parser use this list. */
export const evaluatedPiiTypes = [
  'taiwanId',
  'arc',
  'mobile',
  'landline',
  'creditCard',
  'bankAccount',
  'plate',
  'address',
  'email',
  'taxId',
  'dateBirth',
  'lineId',
  'tracking',
  'order',
  'smsCode',
  'apiKey',
  'name',
  'passportNumber',
  'passportMrz',
] as const;

export type EvaluatedPiiType = (typeof evaluatedPiiTypes)[number];

/** Every type the detectors can emit. The extra types are detected but have no samples in the evaluation corpora. */
export const piiTypes = [...evaluatedPiiTypes, 'nhiCardNumber', 'cardExpiry', 'cardSecurityCode', 'licenseNumber'] as const;

export type PiiType = (typeof piiTypes)[number];

export interface Span {
  type: PiiType;
  start: number;
  end: number;
  text: string;
  source: 'rule';
  confidence: number;
  reason: string;
}

export type EvidenceLevel = 'loose' | 'context' | 'checksum';

export interface Candidate {
  type: PiiType;
  start: number;
  end: number;
  confidence: number;
  reason: string;
  evidence: EvidenceLevel;
}

export interface NormalizedText {
  raw: string;
  text: string;
  /** normalized UTF-16 boundary -> raw UTF-16 boundary */
  rawOffsets: number[];
}
