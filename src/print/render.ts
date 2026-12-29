import {
  alignToCss, paperSizeMm, type PrintBlock, type PrintTemplateConfig,
} from './config';
import { detailValue, fieldValue, itemToRow, type PrintContext, type PrintRow } from './fields';

/** HTML 转义（容忍非字符串值，避免模板自定义字段导致渲染中断） */
export function escapeHtml(text: unknown): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 渲染选项 */
export interface RenderOptions {
  /** 只渲染指定联次（为空则渲染全部勾选的联次） */
  onlyCopies?: string[];
}

const COPY_COLOR_HEX: Record<string, string> = {
  白: '#ffffff',
  红: '#d9534f',
  蓝: '#4a7ebb',
  黄: '#d9a520',
};

const COPY_BAR_TEXT: Record<string, string> = {
  白: '#222222',
  红: '#ffffff',
  蓝: '#ffffff',
  黄: '#222222',
};

/** 依据纸张与区块估算每页可容纳的明细行数 */
export function estimateRowCapacity(config: PrintTemplateConfig, page: 'first' | 'continue'): number {
  const size = paperSizeMm(config);
  const landscape = config['纸张方向'] === '横向';
  const pageHeight = landscape ? size.宽 : size.高;
  const margin = config['页边距毫米'];
  let used = margin.上 + margin.下;
  if (page === 'first') {
    used += 16 + 12 + 18 + 14;
    if (config['显示欠款栏']) used += 14;
    if (config['显示收款账户']) used += 8;
    if (config['显示条款文字']) used += 20;
    if (config['显示签收盖章区']) used += 22;
    used += 8;
  } else {
    used += 16;
  }
  const rowHeight = Math.max(4, config['正文字号'] * 0.62);
  const capacity = Math.floor((pageHeight - used) / rowHeight);
  return Math.max(5, capacity);
}

/** 每页明细行数：固定行数优先，否则按纸张自动估算 */
export function rowsPerPage(config: PrintTemplateConfig, page: 'first' | 'continue'): number {
  if (config['明细固定行数'] > 0) return config['明细固定行数'];
  return estimateRowCapacity(config, page);
}

/** 把明细行按每页容量切片 */
export function chunkRows(rows: PrintRow[], size: number): PrintRow[][] {
  if (size <= 0) return [rows];
  const pages: PrintRow[][] = [];
  for (let i = 0; i < rows.length; i += size) pages.push(rows.slice(i, i + size));
  return pages.length > 0 ? pages : [[]];
}

/** 明细表 HTML */
function renderDetailTable(
  config: PrintTemplateConfig,
  rows: PrintRow[],
  startIndex: number,
  blankRows: number,
): string {
  const columns = config['明细列'].filter((c) => {
    if (!config['含售价']) return c['字段'] !== '明细.单价' && c['字段'] !== '明细.金额';
    return true;
  });
  if (columns.length === 0) return '';
  const totalWidth = columns.reduce((sum, c) => sum + (c.宽度 || 10), 0) || 100;
  const colgroup = columns
    .map((c) => `<col style="width:${(((c.宽度 || 10) / totalWidth) * 100).toFixed(2)}%">`)
    .join('');
  const head = `<tr>${columns.map((c) => (
    `<th style="text-align:${alignToCss(c['对齐'])}">${escapeHtml(c['标题'])}</th>`
  )).join('')}</tr>`;

  const bodyRows: string[] = [];
  rows.forEach((row, i) => {
    bodyRows.push(`<tr>${columns.map((c) => (
      `<td style="text-align:${alignToCss(c['对齐'])}">${escapeHtml(detailValue(c['字段'], row, startIndex + i))}</td>`
    )).join('')}</tr>`);
  });
  for (let i = 0; i < blankRows; i += 1) {
    bodyRows.push(`<tr>${columns.map(() => '<td>&nbsp;</td>').join('')}</tr>`);
  }
  return `<table class="detail">
<colgroup>${colgroup}</colgroup>
<thead>${head}</thead>
<tbody>${bodyRows.join('')}</tbody>
</table>`;
}

/** 标签值网格（单据信息等） */
function renderFieldGrid(fields: string[], ctx: PrintContext, config: PrintTemplateConfig): string {
  const cells = fields.map((key) => {
    const label = key.split('.').pop() ?? key;
    const value = fieldValue(key, ctx, { 标题文字: config['标题文字'] });
    return `<div class="kv"><span class="k">${escapeHtml(label)}</span><span class="v">${escapeHtml(value)}</span></div>`;
  });
  return `<div class="grid">${cells.join('')}</div>`;
}

/** 区块默认字段 */
export function defaultFieldsFor(blockKey: string): string[] {
  switch (blockKey) {
    case '标题区': return ['公司抬头', '单据标题', '联次说明'];
    case '单据信息': return ['单号', '单据日期', '送货日期', '页码', '出货仓库', '部门名称'];
    case '往来单位': return ['客户名称', '客户地址', '客户电话', '联系人', '销货单位名称', '销货单位地址', '销货单位电话'];
    case '金额汇总': return ['总数量', '小写金额', '大写金额', '费用', '本单应收'];
    case '欠款结算': return ['已收金额', '本单未收', '前欠金额', '累计欠款'];
    case '收款账户': return ['收款账户'];
    case '条款声明': return ['温馨提示'];
    case '签收盖章': return ['制单人', '审核人', '发货人', '送货员', '司机姓名', '车牌号', '客户签收'];
    case '页脚': return ['备注'];
    default: return [];
  }
}

/** 区块 HTML */
function renderBlock(
  block: PrintBlock,
  config: PrintTemplateConfig,
  ctx: PrintContext,
  rows: PrintRow[],
  startIndex: number,
  blankRows: number,
): string {
  const blockKey = block['区块'];
  const fields = block['字段'] && block['字段'].length > 0
    ? block['字段']
    : defaultFieldsFor(blockKey);
  switch (blockKey) {
    case '标题区': {
      const title = escapeHtml(config['标题文字']);
      const company = fieldValue('公司抬头', ctx);
      const address = fieldValue('公司地址', ctx);
      const phone = fieldValue('公司电话', ctx);
      return `<div class="title-area">
  <div class="doc-title">${title}</div>
  ${company ? `<div class="company">${escapeHtml(company)}</div>` : ''}
  ${address || phone ? `<div class="company-sub">${escapeHtml([address, phone].filter(Boolean).join('　'))}</div>` : ''}
</div>`;
    }
    case '单据信息':
      return `<div class="block">${renderFieldGrid(fields, ctx, config)}</div>`;
    case '往来单位': {
      const customer = ['客户名称', '客户地址', '客户电话', '联系人'].filter((f) => fields.includes(f));
      const vendor = ['销货单位名称', '销货单位地址', '销货单位电话'].filter((f) => fields.includes(f));
      const box = (title: string, list: string[]) => {
        const rowsHtml = list.map((f) => {
          const label = f.split('.').pop() ?? f;
          return `<div class="side-line"><span class="k">${escapeHtml(label)}</span><span class="v">${escapeHtml(fieldValue(f, ctx))}</span></div>`;
        }).join('');
        return `<div class="side-box"><div class="side-title">${escapeHtml(title)}</div>${rowsHtml}</div>`;
      };
      return `<div class="two-col">
  ${box('购货 / 收货单位', customer)}
  ${box('销货单位', vendor)}
</div>`;
    }
    case '明细表':
      return `<div class="block">${renderDetailTable(config, rows, startIndex, blankRows)}</div>`;
    case '金额汇总': {
      const list = fields.filter((f) => f !== '大写金额' || config['显示大写金额']);
      const rowsHtml = list.map((f) => {
        const label = f.split('.').pop() ?? f;
        return `<div class="sum-line"><span class="k">${escapeHtml(label)}</span><span class="v">${escapeHtml(fieldValue(f, ctx, { 标题文字: config['标题文字'] }))}</span></div>`;
      }).join('');
      return `<div class="sum-box">${rowsHtml}</div>`;
    }
    case '欠款结算': {
      if (!config['显示欠款栏']) return '';
      const list = fields.length ? fields : ['已收金额', '本单未收', '前欠金额', '累计欠款'];
      const rowsHtml = list.map((f) => {
        const label = f.split('.').pop() ?? f;
        return `<div class="sum-line"><span class="k">${escapeHtml(label)}</span><span class="v">${escapeHtml(fieldValue(f, ctx))}</span></div>`;
      }).join('');
      return `<div class="sum-box debt">${rowsHtml}</div>`;
    }
    case '收款账户':
      if (!config['显示收款账户']) return '';
      return `<div class="plain"><span class="k">收款账户：</span>${escapeHtml(fieldValue('收款账户', ctx))}</div>`;
    case '条款声明': {
      if (!config['显示条款文字']) return '';
      const text = config['条款文字'] || '';
      return `<div class="terms">${escapeHtml(text).replace(/\n/g, '<br>')}</div>`;
    }
    case '签收盖章': {
      if (!config['显示签收盖章区']) return '';
      const list = fields.length ? fields : ['制单人', '审核人', '发货人', '送货员', '司机姓名', '车牌号', '客户签收'];
      const cells = list.map((f) => {
        const label = f.split('.').pop() ?? f;
        const value = fieldValue(f, ctx);
        return `<div class="sign"><div class="sign-k">${escapeHtml(label)}</div><div class="sign-v">${escapeHtml(value)}</div></div>`;
      }).join('');
      return `<div class="sign-grid">${cells}</div>`;
    }
    case '页脚': {
      const remark = fieldValue('备注', ctx);
      return `<div class="plain foot">${remark ? `备注：${escapeHtml(remark)}` : ''}</div>`;
    }
    default:
      return '';
  }
}

/**
 * 渲染打印页：多联 × 多页，每页一份完整版式。
 * 续页只保留页码与明细表，避免重复标题占用版面。
 */
export function renderPages(
  config: PrintTemplateConfig,
  ctx: PrintContext,
  rows: PrintRow[],
): string[] {
  const copies = config['联次'].filter((c) => c['打印']);
  const usedCopies = copies.length > 0 ? copies : config['联次'].slice(0, 1);
  const capacity = rowsPerPage(config, 'first');
  const pages = chunkRows(rows, capacity);
  const sheets: string[] = [];

  for (const copy of usedCopies) {
    pages.forEach((pageRows, pageIndex) => {
      const pageCtx: PrintContext = {
        ...ctx,
        copyName: copy['名称'],
        pageNo: pageIndex + 1,
        totalPages: pages.length,
      };
      const blocks = config['区块'].filter((b) => b['可见']);
      const body = blocks.map((block) => {
        if (pageIndex > 0) {
          if (block['区块'] === '标题区') return '';
          if (block['区块'] !== '明细表' && block['区块'] !== '单据信息') return '';
          if (block['区块'] === '单据信息') {
            return renderBlock({ ...block, '字段': ['页码'] }, config, pageCtx, pageRows, pageIndex * capacity, 0);
          }
        }
        const blank = pageIndex === pages.length - 1
          ? Math.max(0, capacity - pageRows.length)
          : 0;
        return renderBlock(block, config, pageCtx, pageRows, pageIndex * capacity, blank);
      }).filter((html) => html !== '').join('\n');

      const color = COPY_COLOR_HEX[copy['颜色']] ?? '#fff';
      const barText = COPY_BAR_TEXT[copy['颜色']] ?? '#222';
      const tag = usedCopies.length > 1
        ? `<div class="copy-tag" style="background:${color};color:${barText}">${escapeHtml(copy['名称'])}</div>`
        : '';
      const watermark = config['水印文字']
        ? `<div class="watermark">${escapeHtml(config['水印文字'])}</div>`
        : '';
      sheets.push(`<div class="sheet">${watermark}${tag}${body}</div>`);
    });
  }
  return sheets;
}

/** 样式表 */
export function renderCss(config: PrintTemplateConfig): string {
  const size = paperSizeMm(config);
  const landscape = config['纸张方向'] === '横向';
  const width = landscape ? size.高 : size.宽;
  const height = landscape ? size.宽 : size.高;
  const m = config['页边距毫米'];
  const fs = config['正文字号'];
  const headBg = config['是否显示表头背景'] ? config['表头背景色'] : 'transparent';
  return `
@page { size: ${width}mm ${height}mm; margin: ${m.上}mm ${m.右}mm ${m.下}mm ${m.左}mm; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body {
  font-family: "${config['正文字体']}", "Microsoft YaHei", "SimSun", sans-serif;
  font-size: ${fs}pt; color: #111; background: #f2f2f2;
  -webkit-print-color-adjust: exact; print-color-adjust: exact;
}
.sheet {
  position: relative;
  width: ${width}mm; min-height: ${height}mm;
  margin: 8mm auto; padding: ${m.上}mm ${m.右}mm ${m.下}mm ${m.左}mm;
  background: #fff;
  page-break-after: always; break-after: page;
}
.sheet:last-child { page-break-after: auto; break-after: auto; }
.copy-tag {
  position: absolute; top: ${m.上}mm; right: 2mm;
  writing-mode: vertical-rl; text-orientation: upright;
  font-size: 11pt; letter-spacing: .3em; padding: 4mm 1mm;
  border: 1px solid #999; border-radius: 1mm;
}
.title-area { text-align: center; margin-bottom: 3mm; }
.doc-title { font-size: ${config['标题字号']}pt; font-weight: 700; letter-spacing: 4px; }
.company { font-size: ${fs + 2}pt; margin-top: 1.5mm; }
.company-sub { font-size: ${fs - 1}pt; color: #333; margin-top: .5mm; }
.block { margin-bottom: 2.5mm; }
.grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 1mm 6mm; }
.kv { display: flex; gap: 2mm; border-bottom: 1px dotted #999; padding: .8mm 0; }
.kv .k { color: #444; min-width: 16mm; }
.kv .v { flex: 1; }
.two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 3mm; margin-bottom: 2.5mm; }
.side-box { border: 1px solid #333; padding: 1.5mm 2mm; }
.side-title { font-weight: 700; text-align: center; margin-bottom: 1mm; }
.side-line { display: flex; gap: 2mm; padding: .6mm 0; }
.side-line .k { color: #444; min-width: 17mm; }
.side-line .v { flex: 1; }
table.detail { width: 100%; border-collapse: collapse; table-layout: fixed; }
table.detail th, table.detail td { border: 1px solid #333; padding: .8mm 1mm; font-size: ${fs}pt; }
table.detail th { background: ${headBg}; font-size: ${config['表头字号']}pt; font-weight: 700; }
table.detail td { height: 6mm; }
.sum-box { width: 90mm; margin-left: auto; margin-bottom: 2.5mm; }
.sum-line { display: flex; justify-content: space-between; border-bottom: 1px dotted #999; padding: .8mm 1mm; }
.sum-line .k { color: #444; }
.sum-line .v { font-weight: 700; }
.sum-box.debt { border: 1px solid #333; width: 110mm; padding: 1mm 2mm; }
.plain { font-size: ${fs}pt; margin-bottom: 2mm; }
.plain.foot { margin-top: 2mm; color: #333; }
.terms { border: 1px solid #666; padding: 1.5mm 2mm; font-size: ${fs - 1}pt; line-height: 1.5; margin-bottom: 2.5mm; }
.sign-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4mm 6mm; margin-top: 4mm; }
.sign { border-bottom: 1px solid #333; padding-bottom: 1mm; }
.sign-k { color: #444; font-size: ${fs - 1}pt; }
.sign-v { min-height: 6mm; }
.watermark {
  position: absolute; top: 45%; left: 0; width: 100%; text-align: center;
  font-size: 42pt; color: rgba(0,0,0,.08); transform: rotate(-18deg); pointer-events: none;
}
@media print {
  body { background: #fff; }
  .sheet { margin: 0; }
}`;
}

/** 渲染完整打印 HTML（多联 × 多页） */
export function renderPrintHtml(
  config: PrintTemplateConfig,
  ctx: PrintContext,
  rows: PrintRow[],
  options: RenderOptions = {},
): string {
  let copies = config['联次'].filter((c) => c['打印']);
  if (options.onlyCopies && options.onlyCopies.length > 0) {
    copies = copies.filter((c) => options.onlyCopies?.includes(c['名称']));
  }
  if (copies.length === 0) copies = config['联次'].slice(0, 1);
  const scoped: PrintTemplateConfig = { ...config, '联次': copies };
  const sheets = renderPages(scoped, ctx, rows);
  const css = renderCss(config);
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(config['模板名称'] || config['标题文字'])}</title>
<style>${css}</style>
</head>
<body>${sheets.join('\n')}</body>
</html>`;
}

/** 构造单据打印行 */
export function buildPrintRows(ctx: PrintContext): PrintRow[] {
  return ctx.items.map((item, index) => itemToRow(item, index));
}

/** 计算某单据应打印的页数（用于页码显示） */
export function computePageCount(config: PrintTemplateConfig, rowCount: number): number {
  if (rowCount <= 0) return 1;
  const capacity = rowsPerPage(config, 'first');
  return Math.max(1, Math.ceil(rowCount / capacity));
}

/** 单据打印上下文的默认构造 */
export function defaultPrintContext(): PrintContext {
  return {
    items: [],
    operatorName: '',
    auditorName: '',
    shipperName: '',
    driverName: '',
    plateNumber: '',
    bankAccount: '',
    receivedMilli: 0,
    previousDebtMilli: 0,
    feeMilli: 0,
    pageNo: 1,
    totalPages: 1,
    copyName: '',
    extras: {},
  };
}
