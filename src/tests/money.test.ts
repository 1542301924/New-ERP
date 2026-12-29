import { describe, expect, it } from 'vitest';
import { formatMilliQty, formatMilliYuan, milliToYuan, multiplyMilliYuan, qtyToMilli, yuanToMilli } from '../db/money';

describe('金额与数量整数化（分/厘/毫）', () => {
  it('元转毫保留分、厘、毫精度', () => {
    expect(yuanToMilli('1260.00')).toBe(12_600_000);
    expect(yuanToMilli('0.001')).toBe(10);
    expect(yuanToMilli('0.0001')).toBe(1);
    expect(yuanToMilli(7.99)).toBe(79_900);
    expect(milliToYuan(79_900)).toBe(7.99);
    expect(formatMilliYuan(12_600_000)).toBe('1260.00');
    expect(formatMilliYuan(10, 4)).toBe('0.0010');
  });

  it('数量转毫件并正确相乘', () => {
    expect(qtyToMilli('120')).toBe(120_000);
    expect(qtyToMilli('1.005')).toBe(1005);
    expect(formatMilliQty(120_000)).toBe('120');
    expect(formatMilliQty(1005)).toBe('1.005');
    expect(multiplyMilliYuan(yuanToMilli(7), qtyToMilli(120))).toBe(yuanToMilli(840));
  });

  it('拒绝非法数值', () => {
    expect(() => yuanToMilli('abc')).toThrow('金额不是有效数字');
    expect(() => qtyToMilli('')).toThrow('数量不是有效数字');
  });
});
