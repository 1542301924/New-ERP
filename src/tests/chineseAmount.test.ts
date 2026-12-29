import { describe, expect, it } from 'vitest';
import { toChineseAmount } from '../utils/chineseAmount';
import { yuanToMilli } from '../db/money';

describe('人民币大写金额', () => {
  it.each([
    ['1260.00', '壹仟贰佰陆拾元整'],
    ['61.79', '陆拾壹元柒角玖分'],
    ['149500.00', '壹拾肆万玖仟伍佰元整'],
    ['792', '柒佰玖拾贰元整'],
    ['0.00', '零元整'],
    ['10001', '壹万零壹元整'],
    ['10.50', '壹拾元伍角'],
    ['100.05', '壹佰元零伍分'],
  ])('%-10s → %s', (input, expected) => {
    expect(toChineseAmount(yuanToMilli(input))).toBe(expected);
  });

  it('支持负金额', () => {
    expect(toChineseAmount(yuanToMilli(-12))).toBe('负壹拾贰元整');
  });
});
