/**
 * 金额统一以「毫」为单位整数存储：1 元 = 10000 毫（兼容分/厘/毫精度）。
 * 数量统一以「毫件」为单位整数存储：1 件 = 1000 毫件（3 位小数）。
 * 口径与桌面端 src/db/money.ts 完全一致。
 */
const MILLI_PER_YUAN = 10000;
const MILLI_PER_UNIT = 1000;

function parseNumber(value, label) {
  if (typeof value === 'string' && value.trim() === '') throw new Error(label + '不是有效数字');
  const parsed = typeof value === 'string' ? Number(value.trim()) : value;
  if (!Number.isFinite(parsed)) throw new Error(label + '不是有效数字');
  return parsed;
}

function yuanToMilli(yuan) {
  return Math.round(parseNumber(yuan, '金额') * MILLI_PER_YUAN);
}

function milliToYuan(milli) {
  return milli / MILLI_PER_YUAN;
}

function formatMilliYuan(milli, digits = 2) {
  return (milli / MILLI_PER_YUAN).toFixed(digits);
}

function qtyToMilli(qty) {
  return Math.round(parseNumber(qty, '数量') * MILLI_PER_UNIT);
}

function milliToQty(milli) {
  return milli / MILLI_PER_UNIT;
}

function formatMilliQty(milli) {
  const value = milli / MILLI_PER_UNIT;
  return Number.isInteger(value) ? String(value) : value.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
}

function multiplyMilliYuan(priceMilli, qtyMilli) {
  return Math.round((priceMilli * qtyMilli) / MILLI_PER_UNIT);
}

module.exports = {
  MILLI_PER_YUAN,
  MILLI_PER_UNIT,
  yuanToMilli,
  milliToYuan,
  formatMilliYuan,
  qtyToMilli,
  milliToQty,
  formatMilliQty,
  multiplyMilliYuan,
};
