/** 单号前缀表：与桌面端冻结格式「前缀 + YYMMDD + 4 位流水」完全一致，不可改格式 */
const DOCUMENT_PREFIX = {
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

/** 单据方向：in 入库，out 出库 */
const DOCUMENT_DIRECTION = {
  purchase_in: 'in',
  purchase_return: 'out',
  production_in: 'in',
  defect_rework: 'in',
  sales: 'out',
  customer_return: 'in',
  dept_issue: 'out',
  dept_return: 'in',
  stocktake_surplus: 'in',
  stocktake_loss: 'out',
  receipt: 'none',
  payment: 'none',
};

const DOCUMENT_LABEL = {
  purchase_in: '采购入库',
  purchase_return: '采购退货',
  production_in: '生产入库',
  defect_rework: '返工入库',
  sales: '商品销售',
  customer_return: '顾客退货',
  dept_issue: '部门领用',
  dept_return: '部门退库',
  stocktake_surplus: '库存盘盈',
  stocktake_loss: '库存盘亏',
  receipt: '收款单',
  payment: '付款单',
};

/** 移动端开单页提供的单据类型 */
const QUICK_DOC_TYPES = [
  { type: 'sales', label: '销售出库', direction: 'out', partnerKind: 'customer' },
  { type: 'purchase_in', label: '采购入库', direction: 'in', partnerKind: 'supplier' },
  { type: 'purchase_return', label: '采购退货', direction: 'out', partnerKind: 'supplier' },
  { type: 'customer_return', label: '顾客退货', direction: 'in', partnerKind: 'customer' },
  { type: 'dept_issue', label: '部门领用', direction: 'out', partnerKind: 'none' },
  { type: 'stocktake_surplus', label: '库存盘盈', direction: 'in', partnerKind: 'none' },
  { type: 'stocktake_loss', label: '库存盘亏', direction: 'out', partnerKind: 'none' },
];

function formatDocumentNo(type, dateStr, sequence) {
  const prefix = DOCUMENT_PREFIX[type];
  if (!prefix) throw new Error('未知单据类型');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) throw new Error('单据日期格式应为 YYYY-MM-DD');
  if (!Number.isInteger(sequence) || sequence < 1) throw new Error('单据流水号必须为正整数');
  const yymmdd = dateStr.slice(2, 4) + dateStr.slice(5, 7) + dateStr.slice(8, 10);
  return prefix + yymmdd + String(sequence).padStart(4, '0');
}

function documentSequenceKey(accountId, type, dateStr) {
  return 'doc:' + accountId + ':' + DOCUMENT_PREFIX[type] + ':' + dateStr;
}

/** 按账套 + 单据类型 + 日期递增流水，返回新单号 */
function nextDocumentNo(state, type, dateStr) {
  const key = documentSequenceKey(state.accountId, type, dateStr);
  const next = (state.sequences[key] || 0) + 1;
  state.sequences[key] = next;
  return formatDocumentNo(type, dateStr, next);
}

module.exports = {
  DOCUMENT_PREFIX,
  DOCUMENT_DIRECTION,
  DOCUMENT_LABEL,
  QUICK_DOC_TYPES,
  formatDocumentNo,
  documentSequenceKey,
  nextDocumentNo,
};
