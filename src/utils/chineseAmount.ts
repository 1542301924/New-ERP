import type { MilliYuan } from '../db/types';

const DIGITS = ['零', '壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖'];
const SMALL_UNITS = ['', '拾', '佰', '仟'];
const BIG_UNITS = ['', '万', '亿', '兆'];

/** 将整数金额（毫，1 元 = 10000 毫）转换为人民币中文大写，精确到分 */
export function toChineseAmount(milli: MilliYuan): string {
  if (!Number.isInteger(milli)) throw new Error('金额必须为毫整数');
  const negative = milli < 0;
  const abs = Math.abs(milli);
  // 1 分 = 100 毫；按分取整（四舍五入）
  const cents = Math.floor((abs + 50) / 100);
  if (cents === 0) return '零元整';

  const yuanPart = Math.floor(cents / 100);
  const jiao = Math.floor((cents % 100) / 10);
  const fen = cents % 10;

  let result = integerToChinese(yuanPart) + '元';
  if (jiao === 0 && fen === 0) {
    result += '整';
  } else {
    if (jiao === 0) {
      result += '零';
    } else {
      result += DIGITS[jiao] + '角';
    }
    if (fen > 0) result += DIGITS[fen] + '分';
  }
  return (negative ? '负' : '') + result;
}

function integerToChinese(value: number): string {
  if (value === 0) return '零';
  const groups: number[] = [];
  let rest = value;
  while (rest > 0) {
    groups.push(rest % 10_000);
    rest = Math.floor(rest / 10_000);
  }
  let output = '';
  let needZero = false;
  for (let i = groups.length - 1; i >= 0; i--) {
    const group = groups[i];
    const bigUnit = BIG_UNITS[i];
    if (group === 0) {
      needZero = true;
      continue;
    }
    if (needZero || (output !== '' && group < 1000)) {
      output += '零';
    }
    output += groupToChinese(group) + bigUnit;
    needZero = false;
  }
  return output.replace(/零+/g, '零').replace(/^零|零$/g, '');
}

function groupToChinese(group: number): string {
  let output = '';
  let zeroFlag = false;
  for (let pos = 3; pos >= 0; pos--) {
    const digit = Math.floor(group / 10 ** pos) % 10;
    if (digit === 0) {
      if (output !== '') zeroFlag = true;
      continue;
    }
    if (zeroFlag) {
      output += '零';
      zeroFlag = false;
    }
    output += DIGITS[digit] + SMALL_UNITS[pos];
  }
  return output;
}
