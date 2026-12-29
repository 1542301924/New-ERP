import type { MilliQty, MilliYuan } from './types';

export const MILLI_PER_YUAN = 10_000;
export const MILLI_PER_UNIT = 1_000;

function parseNumber(value: number | string, label: string): number {
  if (typeof value === 'string' && value.trim() === '') throw new Error(`${label}不是有效数字`);
  const parsed = typeof value === 'string' ? Number(value.trim()) : value;
  if (!Number.isFinite(parsed)) throw new Error(`${label}不是有效数字`);
  return parsed;
}

/** 元（可带小数）→ 毫整数；四舍五入避免浮点误差 */
export function yuanToMilli(yuan: number | string): MilliYuan {
  return Math.round(parseNumber(yuan, '金额') * MILLI_PER_YUAN);
}

/** 毫整数 → 元数字 */
export function milliToYuan(milli: MilliYuan): number {
  return milli / MILLI_PER_YUAN;
}

/** 毫整数 → 固定小数位文本，默认 2 位 */
export function formatMilliYuan(milli: MilliYuan, digits = 2): string {
  return (milli / MILLI_PER_YUAN).toFixed(digits);
}

/** 件（可带 3 位小数）→ 毫件整数 */
export function qtyToMilli(qty: number | string): MilliQty {
  return Math.round(parseNumber(qty, '数量') * MILLI_PER_UNIT);
}

export function milliToQty(milli: MilliQty): number {
  return milli / MILLI_PER_UNIT;
}

export function formatMilliQty(milli: MilliQty): string {
  const value = milli / MILLI_PER_UNIT;
  return Number.isInteger(value) ? String(value) : value.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
}

export function multiplyMilliYuan(priceMilli: MilliYuan, qtyMilli: MilliQty): MilliYuan {
  return Math.round((priceMilli * qtyMilli) / MILLI_PER_UNIT);
}
