import type { PrintTemplateConfig } from '../print/config';

/** 金额统一以「毫」为单位整数存储：1 元 = 10000 毫（兼容分/厘/毫精度）。 */
export type MilliYuan = number;
/** 数量统一以「毫件」为单位整数存储：1 件 = 1000 毫件（支持 3 位小数）。 */
export type MilliQty = number;

export interface EntityBase {
  id: string;
  accountId: string;
  createdAt: string;
  updatedAt: string;
}

export interface AccountSet extends EntityBase {
  name: string;
  isDefault: boolean;
  enabled: boolean;
  companyName: string;
  companyAddress: string;
  companyPhone: string;
  /** 是否允许普通角色编辑打印模板（Q8.5：默认都有，可关闭） */
  printTemplateEditable: boolean;
}

export interface Warehouse extends EntityBase {
  code: string;
  name: string;
  warehouseType: string;
  address: string;
  manager: string;
  enabled: boolean;
}

export interface Category extends EntityBase {
  parentId: string | null;
  name: string;
  /** 商品编号自动生成的分类前缀，例如 SP、XW */
  codePrefix: string;
  enabled: boolean;
  sortOrder: number;
}

export interface Product extends EntityBase {
  /** 分类前缀 + 6 位流水 */
  code: string;
  name: string;
  categoryId: string;
  warehouseId: string;
  shelf: string;
  unit: string;
  spec: string;
  productPartsNo: string;
  color: string;
  barcode: string;
  minStockMilli: MilliQty;
  costPriceMilli: MilliYuan;
  salePriceMilli: MilliYuan;
  isGift: boolean;
  disabled: boolean;
  privateFlag: boolean;
  imageDataUrl: string;
  /** 冲突①方案 A 追加字段 */
  batchEnabled: boolean;
  defaultBatchNo: string;
  productionDate: string;
  expiryDate: string;
  costMethod: 'weighted_average' | 'fifo';
  /** 是否为材料套件：出库时按 BOM 展开为子件扣库存 */
  isKit: boolean;
}

export type PartnerKind = 'supplier' | 'customer';

export interface Partner extends EntityBase {
  kind: PartnerKind;
  name: string;
  contact: string;
  phone: string;
  taxNo: string;
  bankName: string;
  bankAccount: string;
  province: string;
  city: string;
  district: string;
  address: string;
  paymentTermsDays: number;
  openingReceivableMilli: MilliYuan;
  openingPayableMilli: MilliYuan;
  remark: string;
  enabled: boolean;
}

export interface Department extends EntityBase {
  code: string;
  name: string;
  manager: string;
  remark: string;
  enabled: boolean;
}

export interface Role extends EntityBase {
  name: string;
  description: string;
  permissions: string[];
  enabled: boolean;
}

export interface Operator extends EntityBase {
  username: string;
  displayName: string;
  passwordHash: string;
  salt: string;
  roleId: string;
  /** 数据范围：空数组表示不限仓库 */
  warehouseIds: string[];
  enabled: boolean;
  lastLoginAt: string;
}

export interface Sequence {
  key: string;
  current: number;
  updatedAt: string;
}

export interface AuditLog extends EntityBase {
  operatorId: string;
  operatorName: string;
  action: string;
  targetType: string;
  targetId: string;
  detail: string;
  ip: string;
}

export type DocumentType =
  | 'purchase_in'
  | 'purchase_return'
  | 'production_in'
  | 'defect_rework'
  | 'sales'
  | 'customer_return'
  | 'dept_issue'
  | 'dept_return'
  | 'stocktake_surplus'
  | 'stocktake_loss'
  | 'receipt'
  | 'payment';

export type DocumentStatus = 'draft' | 'pending_audit' | 'approved' | 'void';

export interface StockDocument extends EntityBase {
  type: DocumentType;
  no: string;
  date: string;
  status: DocumentStatus;
  warehouseId: string;
  partnerId: string;
  departmentId: string;
  operatorName: string;
  auditorName: string;
  auditedAt: string;
  receivedAmountMilli: MilliYuan;
  remark: string;
  isOpening: boolean;
  /** 明细合计数量 */
  totalQtyMilli: MilliQty;
  /** 明细合计金额（应收/应付口径，赠品计 0） */
  totalAmountMilli: MilliYuan;
  /** 出库结转成本合计（赠品按成本计入，用于销售毛利） */
  totalCostMilli: MilliYuan;
  /** 退货关联的原单据（Q1.6-A） */
  sourceDocId: string;
  /** 已退数量（按原单维度累计，用于可退量校验） */
  returnedQtyMilli: MilliQty;
}

export interface StockDocumentItem {
  id: string;
  documentId: string;
  productId: string;
  productCode: string;
  productName: string;
  spec: string;
  unit: string;
  batchNo: string;
  qtyMilli: MilliQty;
  priceMilli: MilliYuan;
  amountMilli: MilliYuan;
  /** 出库结转的单位成本（加权平均或 FIFO 实际成本） */
  costPriceMilli: MilliYuan;
  /** 赠品：单价与金额为 0，但成本照常结转 */
  isGift: boolean;
  /** 由材料套件展开生成的子件行 */
  isKitComponent: boolean;
  /** 套件父行商品 id（子件行使用） */
  kitParentId: string;
  shelf: string;
  remark: string;
}

export interface StockBatch extends EntityBase {
  warehouseId: string;
  productId: string;
  batchNo: string;
  inboundDate: string;
  qtyMilli: MilliQty;
  costPriceMilli: MilliYuan;
  isOpening: boolean;
}

export interface StockFlow extends EntityBase {
  warehouseId: string;
  productId: string;
  batchNo: string;
  /** 命中的批次 id，撤销时据此精确回滚 */
  batchId: string;
  docType: DocumentType;
  docId: string;
  docNo: string;
  qtyDeltaMilli: MilliQty;
  amountDeltaMilli: MilliYuan;
  /** 本次结转的单位成本 */
  costPriceMilli: MilliYuan;
  /** 变动前的单位成本，撤销时恢复用 */
  prevCostPriceMilli: MilliYuan;
  isOpening: boolean;
  remark: string;
}

/** 材料套件 BOM：一个套件商品由哪些子件组成 */
export interface KitComponent extends EntityBase {
  kitProductId: string;
  componentProductId: string;
  /** 单套套件所需的子件数量 */
  qtyMilli: MilliQty;
}

export type LedgerType =
  | 'sales_receivable'   // 销售形成应收
  | 'sales_receipt'      // 销售收款
  | 'sales_return'       // 顾客退货冲减应收
  | 'purchase_payable'   // 采购形成应付
  | 'purchase_payment'   // 采购付款
  | 'purchase_return'    // 采购退货冲减应付
  | 'opening_receivable' // 期初应收
  | 'opening_payable';   // 期初应付

export interface LedgerEntry extends EntityBase {
  partnerId: string;
  type: LedgerType;
  /** 应收方向为增加、应付方向为增加，统一用正负号表达余额变动 */
  amountMilli: MilliYuan;
  docId: string;
  docNo: string;
  date: string;
  remark: string;
}

/**
 * 打印模板：配置体全部使用中文键，用户可在「中文源码视图」中直接修改。
 * 内置模板为系统预置（不可删除，可另存副本后修改）。
 */
export interface PrintTemplate extends EntityBase {
  /** 模板名称 */
  name: string;
  /** 适用的单据 / 报表目标键 */
  targetKey: string;
  /** 中文模板配置 */
  config: PrintTemplateConfig;
  /** 是否为系统内置模板 */
  isBuiltIn: boolean;
  /** 是否为该目标的默认模板 */
  isDefault: boolean;
}
