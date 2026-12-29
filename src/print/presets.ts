import type { AlignType, CopyColor, PrintBlock, PrintColumn, PrintCopy, PrintTemplateConfig } from './config';

/** 可打印的单据 / 报表目标 */
export interface PrintTarget {
  /** 目标键，与单据类型或报表键一致 */
  '键': string;
  /** 中文名称 */
  '名称': string;
  /** 所属分类 */
  '分类': '单据' | '报表';
  /** 单据类是否为出入库单 */
  '库存方向': '入库' | '出库' | '不涉及';
}

/** 一期 24 张单据 / 报表清单（已确认基线） */
export const PRINT_TARGETS: PrintTarget[] = [
  { 键: 'purchase_in', 名称: '采购入库单', 分类: '单据', 库存方向: '入库' },
  { 键: 'purchase_return', 名称: '采购退货单', 分类: '单据', 库存方向: '入库' },
  { 键: 'production_in', 名称: '生产入库单', 分类: '单据', 库存方向: '入库' },
  { 键: 'defect_rework', 名称: '次品返工单', 分类: '单据', 库存方向: '入库' },
  { 键: 'sales', 名称: '商品销售单', 分类: '单据', 库存方向: '出库' },
  { 键: 'customer_return', 名称: '顾客退货单', 分类: '单据', 库存方向: '入库' },
  { 键: 'dept_issue', 名称: '部门领用单', 分类: '单据', 库存方向: '出库' },
  { 键: 'dept_return', 名称: '部门退回单', 分类: '单据', 库存方向: '入库' },
  { 键: 'stocktake_surplus', 名称: '库存盘盈单', 分类: '单据', 库存方向: '入库' },
  { 键: 'stocktake_loss', 名称: '库存盘亏单', 分类: '单据', 库存方向: '出库' },
  { 键: 'receipt', 名称: '收款单', 分类: '单据', 库存方向: '不涉及' },
  { 键: 'payment', 名称: '付款单', 分类: '单据', 库存方向: '不涉及' },
  { 键: 'purchase_summary', 名称: '出库统计表', 分类: '报表', 库存方向: '不涉及' },
  { 键: 'return_summary', 名称: '退库统计表', 分类: '报表', 库存方向: '不涉及' },
  { 键: 'stocktaking', 名称: '库存盘点单', 分类: '报表', 库存方向: '不涉及' },
  { 键: 'stock_query', 名称: '库存查询表', 分类: '报表', 库存方向: '不涉及' },
  { 键: 'stock_alarm', 名称: '库存报警表', 分类: '报表', 库存方向: '不涉及' },
  { 键: 'purchase_detail', 名称: '进销存明细表', 分类: '报表', 库存方向: '不涉及' },
  { 键: 'purchase_summary_all', 名称: '进销存汇总表', 分类: '报表', 库存方向: '不涉及' },
  { 键: 'cost_summary', 名称: '发货成本汇总表', 分类: '报表', 库存方向: '不涉及' },
  { 键: 'gross_summary', 名称: '销售毛利汇总表', 分类: '报表', 库存方向: '不涉及' },
  { 键: 'receivable', 名称: '应收帐表', 分类: '报表', 库存方向: '不涉及' },
  { 键: 'payable', 名称: '应付帐表', 分类: '报表', 库存方向: '不涉及' },
  { 键: 'receipt_list', 名称: '收款登记表', 分类: '报表', 库存方向: '不涉及' },
  { 键: 'payment_list', 名称: '付款登记表', 分类: '报表', 库存方向: '不涉及' },
  { 键: 'product_list', 名称: '商品信息表', 分类: '报表', 库存方向: '不涉及' },
  { 键: 'supplier_list', 名称: '供货商信息表', 分类: '报表', 库存方向: '不涉及' },
  { 键: 'customer_list', 名称: '客户信息表', 分类: '报表', 库存方向: '不涉及' },
];

/** 目标中文名称 */
export function targetName(key: string): string {
  return PRINT_TARGETS.find((t) => t.键 === key)?.名称 ?? key;
}

/** 常见条款库（可在模板编辑器中一键选用） */
export const TERMS_LIBRARY: string[] = [
  '1. 请客户当面点清数量并核对规格，签收即视为数量无误。\n2. 货物出门概不退换，质量异议请于收货后三天内提出。\n3. 货款未付清前，货物所有权仍属我司。',
  '1. 请仔细核对品名、规格与数量，如有异议请于收货后 3 天内书面提出。\n2. 请按指定账户汇款，汇款凭证视为货款已付。\n3. 客户签收即确认欠款成立，须按约定账期付清。',
  '1. 货物经客户签收后，非质量原因不予退换。\n2. 包装破损请当场拒收并拍照留证。\n3. 结算方式以双方合同约定为准。',
  '1. 本单货物价格含税，运费另计。\n2. 收货方签章后本单生效。\n3. 未经我司书面确认不得转售。',
];

/** 明细列定义 */
const SALES_COLUMNS: PrintColumn[] = [
  { 字段: '明细.序号', 标题: '序号', 宽度: 5, 对齐: '居中' },
  { 字段: '明细.商品名称', 标题: '品名', 宽度: 22, 对齐: '左对齐' },
  { 字段: '明细.规格型号', 标题: '规格型号', 宽度: 16, 对齐: '左对齐' },
  { 字段: '明细.单位', 标题: '单位', 宽度: 6, 对齐: '居中' },
  { 字段: '明细.数量', 标题: '数量', 宽度: 8, 对齐: '右对齐' },
  { 字段: '明细.单价', 标题: '单价', 宽度: 9, 对齐: '右对齐' },
  { 字段: '明细.金额', 标题: '金额', 宽度: 12, 对齐: '右对齐' },
  { 字段: '明细.备注', 标题: '备注', 宽度: 14, 对齐: '左对齐' },
];

/** 不含售价的明细列（样张中的发货单版本） */
const NO_PRICE_COLUMNS: PrintColumn[] = [
  { 字段: '明细.序号', 标题: '序号', 宽度: 6, 对齐: '居中' },
  { 字段: '明细.商品名称', 标题: '产品名称', 宽度: 28, 对齐: '左对齐' },
  { 字段: '明细.规格型号', 标题: '规格型号', 宽度: 24, 对齐: '左对齐' },
  { 字段: '明细.单位', 标题: '单位', 宽度: 8, 对齐: '居中' },
  { 字段: '明细.数量', 标题: '数量', 宽度: 10, 对齐: '右对齐' },
  { 字段: '明细.备注', 标题: '备注', 宽度: 24, 对齐: '左对齐' },
];

/** 通用区块顺序 */
function defaultBlocks(includeDebt: boolean, includeBank: boolean): PrintBlock[] {
  const blocks: PrintBlock[] = [
    { 区块: '标题区', 字段: [], 可见: true },
    { 区块: '单据信息', 字段: [], 可见: true },
    { 区块: '往来单位', 字段: [], 可见: true },
    { 区块: '明细表', 字段: [], 可见: true },
    { 区块: '金额汇总', 字段: [], 可见: true },
  ];
  if (includeDebt) blocks.push({ 区块: '欠款结算', 字段: [], 可见: true });
  if (includeBank) blocks.push({ 区块: '收款账户', 字段: [], 可见: true });
  blocks.push({ 区块: '条款声明', 字段: [], 可见: true });
  blocks.push({ 区块: '签收盖章', 字段: [], 可见: true });
  blocks.push({ 区块: '页脚', 字段: [], 可见: true });
  return blocks;
}

/** 联次预设 */
export function copiesOf(names: Array<{ 名称: string; 颜色: CopyColor }>): PrintCopy[] {
  return names.map((n) => ({ ...n, 打印: true }));
}

export const COPY_PRESETS: Record<string, Array<{ 名称: string; 颜色: CopyColor }>> = {
  单联: [{ 名称: '存根', 颜色: '白' }],
  两联: [{ 名称: '存根', 颜色: '白' }, { 名称: '客户', 颜色: '红' }],
  三联: [{ 名称: '存根', 颜色: '白' }, { 名称: '客户', 颜色: '红' }, { 名称: '财务', 颜色: '黄' }],
  四联: [
    { 名称: '存根', 颜色: '白' },
    { 名称: '客户', 颜色: '红' },
    { 名称: '回单', 颜色: '蓝' },
    { 名称: '仓库', 颜色: '黄' },
  ],
};

/** 生成一份模板配置 */
export function buildTemplateConfig(overrides: Partial<PrintTemplateConfig> = {}): PrintTemplateConfig {
  const base: PrintTemplateConfig = {
    '模板名称': '未命名模板',
    '单据类型': 'sales',
    '标题文字': '商品销售单',
    '纸张大小': 'A4',
    '自定义宽度毫米': 210,
    '自定义高度毫米': 297,
    '纸张方向': '纵向',
    '页边距毫米': { 上: 10, 下: 10, 左: 10, 右: 10 },
    '标题字号': 18,
    '标题对齐': '居中',
    '正文字体': '宋体',
    '正文字号': 9,
    '表头字号': 9,
    '表头背景色': '#f2f2f2',
    '是否显示表头背景': true,
    '含售价': true,
    '显示大写金额': true,
    '显示欠款栏': true,
    '显示收款账户': true,
    '显示签收盖章区': true,
    '显示条款文字': true,
    '条款文字': TERMS_LIBRARY[0],
    '明细列': SALES_COLUMNS.map((c) => ({ ...c })),
    '明细固定行数': 10,
    '明细自动续页': true,
    '区块': defaultBlocks(true, true),
    '联次': copiesOf(COPY_PRESETS['三联']),
    '打印份数': 1,
    '水印文字': '',
  };
  return { ...base, ...overrides };
}

/** 内置模板定义（预置策略：1 套通用主模板 + 4 种标题变体 + 含/不含售价 + 3/4 联） */
export interface BuiltInTemplate {
  key: string;
  name: string;
  config: PrintTemplateConfig;
}

export const BUILT_IN_TEMPLATES: BuiltInTemplate[] = [
  {
    key: 'sales_standard_3',
    name: '商品销售单·标准三联（含售价）',
    config: buildTemplateConfig({
      '模板名称': '商品销售单·标准三联（含售价）',
      '单据类型': 'sales',
      '标题文字': '商品销售单',
      '联次': copiesOf(COPY_PRESETS['三联']),
    }),
  },
  {
    key: 'sales_standard_4',
    name: '商品销售单·四联（含售价）',
    config: buildTemplateConfig({
      '模板名称': '商品销售单·四联（含售价）',
      '单据类型': 'sales',
      '标题文字': '商品销售单',
      '联次': copiesOf(COPY_PRESETS['四联']),
    }),
  },
  {
    key: 'sales_delivery_3',
    name: '商品销售单·送货单三联',
    config: buildTemplateConfig({
      '模板名称': '商品销售单·送货单三联',
      '单据类型': 'sales',
      '标题文字': '送货单',
      '联次': copiesOf(COPY_PRESETS['三联']),
    }),
  },
  {
    key: 'sales_outbound_3',
    name: '商品销售单·销售出库单三联',
    config: buildTemplateConfig({
      '模板名称': '商品销售单·销售出库单三联',
      '单据类型': 'sales',
      '标题文字': '销售出库单',
      '联次': copiesOf(COPY_PRESETS['三联']),
    }),
  },
  {
    key: 'sales_delivery_noprice_3',
    name: '商品销售单·发货单三联（不含售价）',
    config: buildTemplateConfig({
      '模板名称': '商品销售单·发货单三联（不含售价）',
      '单据类型': 'sales',
      '标题文字': '发货单',
      '含售价': false,
      '明细列': NO_PRICE_COLUMNS.map((c) => ({ ...c })),
      '联次': copiesOf(COPY_PRESETS['三联']),
    }),
  },
  {
    key: 'purchase_in_2',
    name: '采购入库单·标准两联',
    config: buildTemplateConfig({
      '模板名称': '采购入库单·标准两联',
      '单据类型': 'purchase_in',
      '标题文字': '采购入库单',
      '显示欠款栏': false,
      '明细列': SALES_COLUMNS.map((c) => ({ ...c })),
      '联次': copiesOf(COPY_PRESETS['两联']),
    }),
  },
  {
    key: 'purchase_return_2',
    name: '采购退货单·标准两联',
    config: buildTemplateConfig({
      '模板名称': '采购退货单·标准两联',
      '单据类型': 'purchase_return',
      '标题文字': '采购退货单',
      '显示欠款栏': false,
      '联次': copiesOf(COPY_PRESETS['两联']),
    }),
  },
  {
    key: 'production_in_2',
    name: '生产入库单·标准两联',
    config: buildTemplateConfig({
      '模板名称': '生产入库单·标准两联',
      '单据类型': 'production_in',
      '标题文字': '生产入库单',
      '显示欠款栏': false,
      '联次': copiesOf(COPY_PRESETS['两联']),
    }),
  },
  {
    key: 'defect_rework_1',
    name: '次品返工单·单联',
    config: buildTemplateConfig({
      '模板名称': '次品返工单·单联',
      '单据类型': 'defect_rework',
      '标题文字': '次品返工单',
      '显示欠款栏': false,
      '显示收款账户': false,
      '联次': copiesOf(COPY_PRESETS['单联']),
    }),
  },
  {
    key: 'customer_return_2',
    name: '顾客退货单·标准两联',
    config: buildTemplateConfig({
      '模板名称': '顾客退货单·标准两联',
      '单据类型': 'customer_return',
      '标题文字': '顾客退货单',
      '联次': copiesOf(COPY_PRESETS['两联']),
    }),
  },
  {
    key: 'dept_issue_1',
    name: '部门领用单·单联',
    config: buildTemplateConfig({
      '模板名称': '部门领用单·单联',
      '单据类型': 'dept_issue',
      '标题文字': '部门领用单',
      '显示欠款栏': false,
      '显示收款账户': false,
      '联次': copiesOf(COPY_PRESETS['单联']),
    }),
  },
  {
    key: 'dept_return_1',
    name: '部门退回单·单联',
    config: buildTemplateConfig({
      '模板名称': '部门退回单·单联',
      '单据类型': 'dept_return',
      '标题文字': '部门退回单',
      '显示欠款栏': false,
      '显示收款账户': false,
      '联次': copiesOf(COPY_PRESETS['单联']),
    }),
  },
  {
    key: 'stocktake_surplus_1',
    name: '库存盘盈单·单联',
    config: buildTemplateConfig({
      '模板名称': '库存盘盈单·单联',
      '单据类型': 'stocktake_surplus',
      '标题文字': '库存盘盈单',
      '显示欠款栏': false,
      '显示收款账户': false,
      '联次': copiesOf(COPY_PRESETS['单联']),
    }),
  },
  {
    key: 'stocktake_loss_1',
    name: '库存盘亏单·单联',
    config: buildTemplateConfig({
      '模板名称': '库存盘亏单·单联',
      '单据类型': 'stocktake_loss',
      '标题文字': '库存盘亏单',
      '显示欠款栏': false,
      '显示收款账户': false,
      '联次': copiesOf(COPY_PRESETS['单联']),
    }),
  },
  {
    key: 'receipt_2',
    name: '收款单·标准两联',
    config: buildTemplateConfig({
      '模板名称': '收款单·标准两联',
      '单据类型': 'receipt',
      '标题文字': '收款单',
      '联次': copiesOf(COPY_PRESETS['两联']),
    }),
  },
  {
    key: 'payment_2',
    name: '付款单·标准两联',
    config: buildTemplateConfig({
      '模板名称': '付款单·标准两联',
      '单据类型': 'payment',
      '标题文字': '付款单',
      '联次': copiesOf(COPY_PRESETS['两联']),
    }),
  },
];

/** 报表类模板列定义 */
export const REPORT_COLUMNS: Record<string, PrintColumn[]> = {
  purchase_summary_all: [
    { 字段: '明细.商品编号', 标题: '商品编号', 宽度: 14, 对齐: '左对齐' },
    { 字段: '明细.商品名称', 标题: '商品名称', 宽度: 24, 对齐: '左对齐' },
    { 字段: '明细.单位', 标题: '单位', 宽度: 7, 对齐: '居中' },
    { 字段: '明细.数量', 标题: '结存数量', 宽度: 11, 对齐: '右对齐' },
    { 字段: '明细.单价', 标题: '结存金额', 宽度: 13, 对齐: '右对齐' },
    { 字段: '明细.金额', 标题: '入库金额', 宽度: 13, 对齐: '右对齐' },
    { 字段: '明细.备注', 标题: '出库成本', 宽度: 13, 对齐: '右对齐' },
  ],
  gross_summary: [
    { 字段: '明细.商品名称', 标题: '单号', 宽度: 20, 对齐: '左对齐' },
    { 字段: '明细.规格型号', 标题: '日期', 宽度: 14, 对齐: '居中' },
    { 字段: '明细.金额', 标题: '销售金额', 宽度: 14, 对齐: '右对齐' },
    { 字段: '明细.单价', 标题: '发货成本', 宽度: 14, 对齐: '右对齐' },
    { 字段: '明细.数量', 标题: '毛利', 宽度: 13, 对齐: '右对齐' },
    { 字段: '明细.备注', 标题: '毛利率', 宽度: 11, 对齐: '右对齐' },
  ],
  receivable: [
    { 字段: '明细.商品名称', 标题: '客户名称', 宽度: 30, 对齐: '左对齐' },
    { 字段: '明细.规格型号', 标题: '联系电话', 宽度: 18, 对齐: '左对齐' },
    { 字段: '明细.金额', 标题: '应收余额', 宽度: 16, 对齐: '右对齐' },
    { 字段: '明细.备注', 标题: '状态', 宽度: 14, 对齐: '居中' },
  ],
  product_list: [
    { 字段: '明细.商品编号', 标题: '商品编号', 宽度: 14, 对齐: '左对齐' },
    { 字段: '明细.商品名称', 标题: '商品名称', 宽度: 24, 对齐: '左对齐' },
    { 字段: '明细.规格型号', 标题: '规格', 宽度: 14, 对齐: '左对齐' },
    { 字段: '明细.单位', 标题: '单位', 宽度: 7, 对齐: '居中' },
    { 字段: '明细.数量', 标题: '最低库存', 宽度: 11, 对齐: '右对齐' },
    { 字段: '明细.单价', 标题: '当前库存', 宽度: 12, 对齐: '右对齐' },
    { 字段: '明细.金额', 标题: '售价', 宽度: 12, 对齐: '右对齐' },
  ],
};

/** 生成报表类模板配置 */
export function buildReportTemplateConfig(
  targetKey: string, name: string, title: string, columns: PrintColumn[], extra: Partial<PrintTemplateConfig> = {},
): PrintTemplateConfig {
  const align: AlignType = '左对齐';
  return buildTemplateConfig({
    '模板名称': name,
    '单据类型': targetKey,
    '标题文字': title,
    '明细列': columns.map((c) => ({ ...c, 对齐: c.字段 === '明细.商品名称' ? align : c.对齐 })),
    '显示欠款栏': false,
    '显示收款账户': false,
    '显示条款文字': false,
    '明细固定行数': 0,
    '联次': copiesOf(COPY_PRESETS['单联']),
    '区块': [
      { 区块: '标题区', 字段: [], 可见: true },
      { 区块: '单据信息', 字段: ['页码'], 可见: true },
      { 区块: '明细表', 字段: [], 可见: true },
      { 区块: '页脚', 字段: [], 可见: true },
    ],
    ...extra,
  });
}
