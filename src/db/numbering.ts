import type { DocumentType } from './types';

/** 已确认的单号前缀表：前缀 + YYMMDD + 当日四位流水 */
export const DOCUMENT_PREFIX: Record<DocumentType, string> = {
  purchase_in: 'RK',
  purchase_return: 'RT',
  production_in: 'SR',
  defect_rework: 'FG',
  sales: 'XS',
  customer_return: 'XT',
  dept_issue: 'LY',
  dept_return: 'LT',
  stocktake_surplus: 'PY',
  stocktake_loss: 'PK',
  receipt: 'SK',
  payment: 'FK',
};

/** 商品编号：分类前缀 + 6 位流水 */
export function formatProductCode(prefix: string, sequence: number): string {
  const cleanPrefix = prefix.trim().toUpperCase();
  if (!cleanPrefix || !/^[A-Z0-9\u4e00-\u9fa5]+$/.test(cleanPrefix)) {
    throw new Error('分类前缀只能包含字母、数字或汉字');
  }
  if (!Number.isInteger(sequence) || sequence < 1) throw new Error('商品流水号必须为正整数');
  return `${cleanPrefix}${String(sequence).padStart(6, '0')}`;
}

/** 单号：前缀 + YYMMDD + 4 位流水，如 XS2612281001 */
export function formatDocumentNo(type: DocumentType, dateStr: string, sequence: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) throw new Error('单据日期格式应为 YYYY-MM-DD');
  if (!Number.isInteger(sequence) || sequence < 1) throw new Error('单据流水号必须为正整数');
  const yymmdd = dateStr.slice(2, 4) + dateStr.slice(5, 7) + dateStr.slice(8, 10);
  return `${DOCUMENT_PREFIX[type]}${yymmdd}${String(sequence).padStart(4, '0')}`;
}

export function productSequenceKey(accountId: string, prefix: string): string {
  return `product:${accountId}:${prefix.trim().toUpperCase()}`;
}

export function documentSequenceKey(accountId: string, type: DocumentType, dateStr: string): string {
  return `doc:${accountId}:${DOCUMENT_PREFIX[type]}:${dateStr}`;
}
