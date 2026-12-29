import { describe, expect, it } from 'vitest';
import { DOCUMENT_PREFIX, formatDocumentNo, formatProductCode, documentSequenceKey, productSequenceKey } from '../db/numbering';

describe('中文确认后的编号规则', () => {
  it('商品编号 = 分类前缀 + 6 位流水', () => {
    expect(formatProductCode('SP', 1)).toBe('SP000001');
    expect(formatProductCode('xw', 123456)).toBe('XW123456');
    expect(() => formatProductCode('', 1)).toThrow('分类前缀');
    expect(() => formatProductCode('SP', 0)).toThrow('正整数');
  });

  it('单号 = 前缀 + YYMMDD + 4 位流水（图 5 样式）', () => {
    expect(formatDocumentNo('sales', '2026-12-28', 1001)).toBe('XS2612281001');
    expect(formatDocumentNo('purchase_in', '2026-11-14', 3)).toBe('RK2611140003');
    expect(DOCUMENT_PREFIX.customer_return).toBe('XT');
    expect(DOCUMENT_PREFIX.receipt).toBe('SK');
    expect(() => formatDocumentNo('sales', '2026/12/28', 1)).toThrow('YYYY-MM-DD');
  });

  it('流水键唯一区分账套与分类', () => {
    expect(productSequenceKey('a1', 'sp')).toBe('product:a1:SP');
    expect(documentSequenceKey('a1', 'sales', '2026-12-28')).toBe('doc:a1:XS:2026-12-28');
  });
});
