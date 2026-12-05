const TAIWAN_LETTERS = 'ABCDEFGHJKLMNPQRSTUVXYWZIO';

function letterValue(letter: string): number | undefined {
  const index = TAIWAN_LETTERS.indexOf(letter.toUpperCase());
  return index < 0 ? undefined : index + 10;
}

export function isValidTaiwanId(value: string): boolean {
  if (!/^[A-Z][12]\d{8}$/.test(value)) return false;
  const valueOfLetter = letterValue(value[0] ?? '');
  if (valueOfLetter === undefined) return false;
  let total = Math.floor(valueOfLetter / 10) + (valueOfLetter % 10) * 9;
  const weights = [8, 7, 6, 5, 4, 3, 2, 1];
  for (let index = 0; index < weights.length; index += 1) {
    total += Number(value[index + 1]) * (weights[index] ?? 0);
  }
  total += Number(value[9]);
  return total % 10 === 0;
}

export function isValidArc(value: string): boolean {
  if (!/^[A-Z](?:[89]\d{8}|[A-D]\d{8})$/.test(value)) return false;
  const first = letterValue(value[0] ?? '');
  if (first === undefined) return false;
  const secondChar = value[1] ?? '';
  const secondLetter = /[A-D]/.test(secondChar) ? letterValue(secondChar) : undefined;
  const second = secondLetter === undefined ? Number(secondChar) : secondLetter % 10;
  let total = Math.floor(first / 10) + (first % 10) * 9 + second * 8;
  const weights = [7, 6, 5, 4, 3, 2, 1];
  for (let index = 0; index < weights.length; index += 1) {
    total += Number(value[index + 2]) * (weights[index] ?? 0);
  }
  total += Number(value[9]);
  return total % 10 === 0;
}

export function passesLuhn(value: string): boolean {
  if (!/^\d{13,19}$/.test(value)) return false;
  let sum = 0;
  let double = false;
  for (let index = value.length - 1; index >= 0; index -= 1) {
    let digit = Number(value[index]);
    if (double) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    double = !double;
  }
  return sum % 10 === 0;
}

export function isValidTaxId(value: string): boolean {
  if (!/^\d{8}$/.test(value)) return false;
  // 財政部財政資訊中心：2023-04-01 起營利事業統一編號檢查碼邏輯。
  // 各乘積的十位與個位相加後，總和須可被 5 整除；第七碼為 7 時也接受總和加 1。
  const weights = [1, 2, 1, 2, 1, 2, 4, 1];
  let sum = 0;
  for (let index = 0; index < weights.length; index += 1) {
    const product = Number(value[index]) * (weights[index] ?? 0);
    sum += Math.floor(product / 10) + (product % 10);
  }
  return sum % 5 === 0 || (value[6] === '7' && (sum + 1) % 5 === 0);
}
