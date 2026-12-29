import { formatMilliQty, formatMilliYuan } from '../db/money';
import { toChineseAmount } from '../utils/chineseAmount';
import type {
  AccountSet, MilliYuan, Partner, StockDocument, StockDocumentItem, Warehouse,
} from '../db/types';

/** 打印上下文：渲染一张单据所需的全部数据 */
export interface PrintContext {
  /** 单据（报表类可为空） */
  doc?: StockDocument;
  /** 单据明细 */
  items: StockDocumentItem[];
  /** 往来单位（客户 / 供货商） */
  partner?: Partner;
  /** 出入库仓库 */
  warehouse?: Warehouse;
  /** 帐套（提供公司抬头与地址电话） */
  account?: AccountSet;
  /** 制单人 */
  operatorName: string;
  /** 审核人 */
  auditorName: string;
  /** 发货人 / 送货员 */
  shipperName: string;
  /** 司机姓名 */
  driverName: string;
  /** 车牌号 */
  plateNumber: string;
  /** 收款账户（帐套自定义或默认） */
  bankAccount: string;
  /** 本单已收金额 */
  receivedMilli: MilliYuan;
  /** 前欠金额（客户历史欠款） */
  previousDebtMilli: MilliYuan;
  /** 费用 */
  feeMilli: MilliYuan;
  /** 当前页码（从 1 开始） */
  pageNo: number;
  /** 总页数 */
  totalPages: number;
  /** 当前联次名称（多联打印时逐联不同） */
  copyName: string;
  /** 报表类自定义字段 */
  extras: Record<string, string>;
}

/** 可插入字段的中文说明（界面点选插入，用户不需要记代码） */
export interface FieldDef {
  /** 字段键，插入模板时使用 */
  '键': string;
  /** 中文名称 */
  '名称': string;
  /** 所属区块 */
  '分区': string;
  /** 是否为明细行字段（明细表列专用） */
  '明细行': boolean;
}

/** 通用字段字典：单据头 / 往来 / 金额 / 人员等 */
export const PRINT_FIELDS: FieldDef[] = [
  { 键: '公司抬头', 名称: '公司抬头', 分区: '标题区', 明细行: false },
  { 键: '公司地址', 名称: '公司地址', 分区: '标题区', 明细行: false },
  { 键: '公司电话', 名称: '公司电话', 分区: '标题区', 明细行: false },
  { 键: '单据标题', 名称: '单据标题', 分区: '标题区', 明细行: false },
  { 键: '联次说明', 名称: '联次说明（几联）', 分区: '标题区', 明细行: false },
  { 键: '单号', 名称: '单据编号', 分区: '单据信息', 明细行: false },
  { 键: '单据日期', 名称: '单据日期', 分区: '单据信息', 明细行: false },
  { 键: '送货日期', 名称: '送货日期', 分区: '单据信息', 明细行: false },
  { 键: '页码', 名称: '页码（第几页共几页）', 分区: '单据信息', 明细行: false },
  { 键: '出货仓库', 名称: '出货仓库', 分区: '单据信息', 明细行: false },
  { 键: '部门名称', 名称: '领用 / 退回部门', 分区: '单据信息', 明细行: false },
  { 键: '客户名称', 名称: '客户名称', 分区: '往来单位', 明细行: false },
  { 键: '客户地址', 名称: '客户地址', 分区: '往来单位', 明细行: false },
  { 键: '客户电话', 名称: '客户联系电话', 分区: '往来单位', 明细行: false },
  { 键: '联系人', 名称: '联系人', 分区: '往来单位', 明细行: false },
  { 键: '销货单位名称', 名称: '销货单位名称', 分区: '往来单位', 明细行: false },
  { 键: '销货单位地址', 名称: '销货单位地址', 分区: '往来单位', 明细行: false },
  { 键: '销货单位电话', 名称: '销货单位电话', 分区: '往来单位', 明细行: false },
  { 键: '总数量', 名称: '总数量', 分区: '金额汇总', 明细行: false },
  { 键: '小写金额', 名称: '小写合计金额', 分区: '金额汇总', 明细行: false },
  { 键: '大写金额', 名称: '大写合计金额', 分区: '金额汇总', 明细行: false },
  { 键: '费用', 名称: '费用金额', 分区: '金额汇总', 明细行: false },
  { 键: '本单应收', 名称: '本单应收金额', 分区: '金额汇总', 明细行: false },
  { 键: '已收金额', 名称: '已收金额', 分区: '欠款结算', 明细行: false },
  { 键: '本单未收', 名称: '本单未收金额', 分区: '欠款结算', 明细行: false },
  { 键: '前欠金额', 名称: '前欠金额', 分区: '欠款结算', 明细行: false },
  { 键: '累计欠款', 名称: '累计欠款', 分区: '欠款结算', 明细行: false },
  { 键: '收款账户', 名称: '收款账户', 分区: '收款账户', 明细行: false },
  { 键: '制单人', 名称: '制单人', 分区: '签收盖章', 明细行: false },
  { 键: '审核人', 名称: '审核人', 分区: '签收盖章', 明细行: false },
  { 键: '发货人', 名称: '发货人', 分区: '签收盖章', 明细行: false },
  { 键: '送货员', 名称: '送货员', 分区: '签收盖章', 明细行: false },
  { 键: '司机姓名', 名称: '司机姓名', 分区: '签收盖章', 明细行: false },
  { 键: '车牌号', 名称: '车牌号', 分区: '签收盖章', 明细行: false },
  { 键: '经办人', 名称: '经办人', 分区: '签收盖章', 明细行: false },
  { 键: '客户签收', 名称: '客户签收（签字栏）', 分区: '签收盖章', 明细行: false },
  { 键: '备注', 名称: '单据备注', 分区: '页脚', 明细行: false },
  { 键: '温馨提示', 名称: '温馨提示文字', 分区: '条款声明', 明细行: false },
];

/** 明细行字段字典：明细表列可用 */
export const DETAIL_FIELDS: FieldDef[] = [
  { 键: '明细.序号', 名称: '序号', 分区: '明细表', 明细行: true },
  { 键: '明细.订单编号', 名称: '订单编号', 分区: '明细表', 明细行: true },
  { 键: '明细.商品编号', 名称: '商品编号', 分区: '明细表', 明细行: true },
  { 键: '明细.物料编码', 名称: '物料编码', 分区: '明细表', 明细行: true },
  { 键: '明细.商品名称', 名称: '商品名称 / 品名', 分区: '明细表', 明细行: true },
  { 键: '明细.规格型号', 名称: '规格型号', 分区: '明细表', 明细行: true },
  { 键: '明细.单位', 名称: '单位', 分区: '明细表', 明细行: true },
  { 键: '明细.数量', 名称: '数量', 分区: '明细表', 明细行: true },
  { 键: '明细.单价', 名称: '单价', 分区: '明细表', 明细行: true },
  { 键: '明细.金额', 名称: '金额', 分区: '明细表', 明细行: true },
  { 键: '明细.批次号', 名称: '批次号', 分区: '明细表', 明细行: true },
  { 键: '明细.货架', 名称: '货架', 分区: '明细表', 明细行: true },
  { 键: '明细.备注', 名称: '备注', 分区: '明细表', 明细行: true },
];

/** 区块默认字段（区块字段为空时使用） */
export const BLOCK_DEFAULT_FIELDS: Record<string, string[]> = {
  标题区: ['公司抬头', '单据标题', '联次说明'],
  单据信息: ['单号', '单据日期', '送货日期', '页码', '出货仓库', '部门名称'],
  往来单位: ['客户名称', '客户地址', '客户电话', '联系人', '销货单位名称', '销货单位地址', '销货单位电话'],
  金额汇总: ['总数量', '小写金额', '大写金额', '费用', '本单应收'],
  欠款结算: ['已收金额', '本单未收', '前欠金额', '累计欠款'],
  收款账户: ['收款账户'],
  条款声明: ['温馨提示'],
  签收盖章: ['制单人', '审核人', '发货人', '送货员', '司机姓名', '车牌号', '经办人', '客户签收'],
  页脚: ['备注'],
};

/** 打印表格的一行（单据明细与报表行统一使用该结构） */
export interface PrintRow {
  '序号'?: string;
  '订单编号'?: string;
  '商品编号'?: string;
  '物料编码'?: string;
  '商品名称'?: string;
  '规格型号'?: string;
  '单位'?: string;
  '数量'?: string;
  '单价'?: string;
  '金额'?: string;
  '批次号'?: string;
  '货架'?: string;
  '备注'?: string;
}

/** 单据明细 → 打印行 */
export function itemToRow(item: StockDocumentItem, index: number): PrintRow {
  return {
    '序号': String(index + 1),
    '订单编号': '',
    '商品编号': item.productCode,
    '物料编码': item.productCode,
    '商品名称': item.isGift ? `${item.productName}（赠品）` : item.productName,
    '规格型号': item.spec,
    '单位': item.unit,
    '数量': formatMilliQty(item.qtyMilli),
    '单价': formatMilliYuan(item.priceMilli),
    '金额': formatMilliYuan(item.amountMilli),
    '批次号': item.batchNo,
    '货架': item.shelf,
    '备注': item.remark,
  };
}

/** 明细行取值 */
export function detailValue(key: string, row: PrintRow, index: number): string {
  const name = key.startsWith('明细.') ? key.slice(3) : key;
  if (name === '序号') return row['序号'] ?? String(index + 1);
  return row[name as keyof PrintRow] ?? '';
}

/** 通用字段取值 */
export function fieldValue(key: string, ctx: PrintContext, config?: { 标题文字?: string }): string {
  const doc = ctx.doc;
  const account = ctx.account;
  switch (key) {
    case '公司抬头': return account?.companyName ?? '';
    case '公司地址': return account?.companyAddress ?? '';
    case '公司电话': return account?.companyPhone ?? '';
    case '单据标题': return config?.标题文字 ?? '';
    case '联次说明': return ctx.copyName;
    case '单号': return doc?.no ?? '';
    case '单据日期': return doc?.date ?? '';
    case '送货日期': return doc?.date ?? '';
    case '页码': return `第 ${ctx.pageNo} 页 共 ${ctx.totalPages} 页`;
    case '出货仓库': return ctx.warehouse?.name ?? '';
    case '部门名称': return ctx.extras['部门名称'] ?? '';
    case '客户名称': return ctx.partner?.name ?? '';
    case '客户地址': return ctx.partner?.address ?? '';
    case '客户电话': return ctx.partner?.phone ?? '';
    case '联系人': return ctx.partner?.contact ?? '';
    case '销货单位名称': return account?.companyName ?? '';
    case '销货单位地址': return account?.companyAddress ?? '';
    case '销货单位电话': return account?.companyPhone ?? '';
    case '总数量': return formatMilliQty(doc?.totalQtyMilli ?? 0);
    case '小写金额': return formatMilliYuan(doc?.totalAmountMilli ?? 0);
    case '大写金额': return toChineseAmount(doc?.totalAmountMilli ?? 0);
    case '费用': return formatMilliYuan(ctx.feeMilli);
    case '本单应收': return formatMilliYuan(doc?.totalAmountMilli ?? 0);
    case '已收金额': return formatMilliYuan(ctx.receivedMilli);
    case '本单未收': return formatMilliYuan((doc?.totalAmountMilli ?? 0) - ctx.receivedMilli);
    case '前欠金额': return formatMilliYuan(ctx.previousDebtMilli);
    case '累计欠款': return formatMilliYuan(ctx.previousDebtMilli + (doc?.totalAmountMilli ?? 0) - ctx.receivedMilli);
    case '收款账户': return ctx.bankAccount;
    case '制单人': return ctx.operatorName || doc?.operatorName || '';
    case '审核人': return ctx.auditorName || doc?.auditorName || '';
    case '发货人': return ctx.shipperName;
    case '送货员': return ctx.shipperName;
    case '司机姓名': return ctx.driverName;
    case '车牌号': return ctx.plateNumber;
    case '经办人': return ctx.operatorName || doc?.operatorName || '';
    case '客户签收': return '';
    case '备注': return doc?.remark ?? '';
    case '温馨提示': return '';
    default: return ctx.extras[key] ?? '';
  }
}

/** 字段是否存在 */
export function isKnownField(key: string): boolean {
  return PRINT_FIELDS.some((f) => f.键 === key) || DETAIL_FIELDS.some((f) => f.键 === key);
}
