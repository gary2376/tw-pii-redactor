/**
 * Scope: head-office codes on the FISC chip-card ATM interbank transfer list that belong to a
 * bank, an online bank, Chunghwa Post or a credit cooperative. Foreign branches, payment
 * institutions and farmers'/fishermen's associations are out of scope.
 * Source: https://www.fisc.com.tw/TC/Download/atm.pdf (updated 2025-11-13), retrieved 2026-11-22,
 * cross-checked against https://www.fisc.com.tw/TC/OPENDATA/R1_MEMBER.csv and
 * https://www.twnch.org.tw/eACH07.html. Regenerate the comparison with `npm run check:bank-codes`.
 */
export const COMMERCIAL_BANK_CODES = [
  '004', '005', '006', '007', '008', '009', '011', '012', '013', '016', '017', '018', '021',
  '048', '050', '052', '053', '054', '081', '101', '102', '103', '108', '118', '147', '816',
  '805', '806', '807', '808', '809', '810', '812', '822', '803',
] as const;

export const DIGITAL_BANK_CODES = ['823', '824', '826'] as const;

export const POST_BANK_CODES = ['700'] as const;

export const CREDIT_COOPERATIVE_CODES = [
  '104', '114', '115', '119', '120', '124', '127', '130', '132', '146', '158', '161', '162', '163', '165',
  '178', '188', '204', '215', '216', '222', '223', '224',
] as const;

export const RETIRED_BANK_CODES = ['010', '815'] as const;

const TAIWAN_BANK_CODES: ReadonlySet<string> = new Set<string>([
  ...COMMERCIAL_BANK_CODES, ...DIGITAL_BANK_CODES, ...POST_BANK_CODES, ...CREDIT_COOPERATIVE_CODES,
]);

export function isTaiwanBankCode(code: string): boolean {
  return TAIWAN_BANK_CODES.has(code);
}
