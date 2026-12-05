import type { PiiType } from '../core/detectors/types.ts';

const TYPE_LABELS: Readonly<Record<PiiType, string>> = {
  taiwanId: '身分證字號', arc: '居留證號', mobile: '手機號碼', landline: '市內電話',
  creditCard: '信用卡號', bankAccount: '銀行帳號', plate: '車牌號碼', address: '地址',
  email: '電子郵件', taxId: '統一編號', dateBirth: '出生日期', lineId: 'LINE ID',
  tracking: '物流編號', order: '訂單編號', smsCode: '簡訊驗證碼', apiKey: 'API 金鑰',
  name: '姓名', passportNumber: '護照號碼', passportMrz: '護照機讀區', nhiCardNumber: '健保卡號',
  cardExpiry: '信用卡有效期限', cardSecurityCode: '信用卡安全碼', licenseNumber: '駕照號碼',
};

const NON_DETECTOR_LABELS: Readonly<Record<string, string>> = { allText: '所有文字', face: '人臉', barcode: '條碼', phone: '電話', other: '已遮蔽' };

export function piiTypeLabel(type: string): string {
  return NON_DETECTOR_LABELS[type] ?? TYPE_LABELS[type as PiiType] ?? type;
}

export function isLowConfidence(confidence: number): boolean {
  return confidence < 0.8;
}
