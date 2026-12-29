/**
 * 打印模板配置：所有键名均为中文，用户可在「中文源码视图」中直接编辑并保存，
 * 无需接触英文代码。渲染引擎与编辑器共用这一份结构，做到「所见即所存」。
 */

/** 纸张规格 */
export type PaperSize = 'A4' | 'A5' | '80mm' | '58mm' | '自定义';

/** 纸张方向 */
export type PaperOrientation = '纵向' | '横向';

/** 对齐方式 */
export type AlignType = '左对齐' | '居中' | '右对齐';

/** 联次配色 */
export type CopyColor = '白' | '红' | '蓝' | '黄';

/** 明细表的一列 */
export interface PrintColumn {
  /** 字段字典中的键，如「明细.商品名称」 */
  '字段': string;
  /** 表头显示的中文标题 */
  '标题': string;
  /** 列宽占比（同一表格内所有列宽之和不必等于 100，渲染时按比例缩放） */
  '宽度': number;
  /** 对齐方式 */
  '对齐': AlignType;
}

/** 区块：单据上的一个版块，可拖拽调整上下顺序 */
export type BlockKey =
  | '标题区'
  | '单据信息'
  | '往来单位'
  | '明细表'
  | '金额汇总'
  | '欠款结算'
  | '收款账户'
  | '条款声明'
  | '签收盖章'
  | '页脚';

export interface PrintBlock {
  /** 区块名称 */
  '区块': BlockKey;
  /** 该区块包含的字段（按显示顺序），空数组表示使用区块默认字段 */
  '字段': string[];
  /** 是否显示该区块 */
  '可见': boolean;
}

/** 联次：多联打印时每一联的名称与配色 */
export interface PrintCopy {
  /** 联次名称，如「存根」「客户」「财务」 */
  '名称': string;
  /** 联次配色：白 / 红 / 蓝 / 黄 */
  '颜色': CopyColor;
  /** 是否参与打印 */
  '打印': boolean;
}

/** 模板配置主体（中文键，可直接编辑） */
export interface PrintTemplateConfig {
  '模板名称': string;
  /** 适用的单据或报表类型，取值见 PRINT_TARGETS */
  '单据类型': string;
  /** 单据标题文字 */
  '标题文字': string;
  '纸张大小': PaperSize;
  '自定义宽度毫米': number;
  '自定义高度毫米': number;
  '纸张方向': PaperOrientation;
  '页边距毫米': { '上': number; '下': number; '左': number; '右': number };
  '标题字号': number;
  '标题对齐': AlignType;
  '正文字体': string;
  '正文字号': number;
  '表头字号': number;
  '表头背景色': string;
  '是否显示表头背景': boolean;
  /** 含售价：关闭后明细不输出单价与金额（对应样张中的「不含售价」版本） */
  '含售价': boolean;
  /** 是否显示大写金额 */
  '显示大写金额': boolean;
  /** 是否显示欠款结算栏（前欠 / 已收 / 未收 / 累计欠款） */
  '显示欠款栏': boolean;
  /** 是否显示收款账户 */
  '显示收款账户': boolean;
  /** 是否显示签收盖章区 */
  '显示签收盖章区': boolean;
  /** 是否显示条款声明 */
  '显示条款文字': boolean;
  '条款文字': string;
  '明细列': PrintColumn[];
  /** 明细固定行数：留白行数，便于手写补录 */
  '明细固定行数': number;
  /** 明细超出后是否自动续页 */
  '明细自动续页': boolean;
  '区块': PrintBlock[];
  '联次': PrintCopy[];
  '打印份数': number;
  '水印文字': string;
}

/** 纸张尺寸（毫米） */
export const PAPER_SIZE_MM: Record<Exclude<PaperSize, '自定义'>, { 宽: number; 高: number }> = {
  A4: { 宽: 210, 高: 297 },
  A5: { 宽: 148, 高: 210 },
  '80mm': { 宽: 80, 高: 200 },
  '58mm': { 宽: 58, 高: 160 },
};

/** 取模板的实际纸张尺寸（毫米） */
export function paperSizeMm(config: PrintTemplateConfig): { 宽: number; 高: number } {
  if (config['纸张大小'] === '自定义') {
    return { 宽: config['自定义宽度毫米'] || 210, 高: config['自定义高度毫米'] || 297 };
  }
  return PAPER_SIZE_MM[config['纸张大小']];
}

/** 中文对齐 → CSS text-align */
export function alignToCss(align: AlignType): string {
  if (align === '居中') return 'center';
  if (align === '右对齐') return 'right';
  return 'left';
}
