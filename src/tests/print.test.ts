import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/database';
import { ensureSeeded } from '../db/seed';
import { yuanToMilli } from '../db/money';
import type { PrintTemplateConfig } from '../print/config';
import { COPY_PRESETS, buildReportTemplateConfig, REPORT_COLUMNS, buildTemplateConfig } from '../print/presets';import {
  buildPrintRows, computePageCount, defaultPrintContext, escapeHtml,
  renderPrintHtml, rowsPerPage,
} from '../print/render';
import { detailValue, fieldValue, itemToRow, type PrintContext, type PrintRow } from '../print/fields';
import { toXmlSafeFragment } from '../print/exporters';
import {
  deleteTemplate, duplicateTemplate, exportTemplates, getDefaultTemplate,
  importTemplates, listTemplates, restoreBuiltInTemplates, saveTemplate, setDefaultTemplate,
} from '../db/repositories/templates';
import type { StockDocument, StockDocumentItem } from '../db/types';

function makeDoc(overrides: Partial<StockDocument> = {}): StockDocument {
  return {
    id: 'doc1', accountId: 'a1', type: 'sales', no: 'XS2612280001', date: '2026-12-28',
    status: 'approved', warehouseId: 'w1', partnerId: 'p1', departmentId: '',
    operatorName: '张三', auditorName: '李四', auditedAt: '',
    receivedAmountMilli: yuanToMilli(500), remark: '样品单', isOpening: false,
    totalQtyMilli: 10000, totalAmountMilli: yuanToMilli(700), totalCostMilli: yuanToMilli(500),
    sourceDocId: '', returnedQtyMilli: 0, createdAt: '', updatedAt: '', ...overrides,
  };
}

function makeItem(overrides: Partial<StockDocumentItem> = {}): StockDocumentItem {
  return {
    id: 'i1', documentId: 'doc1', productId: 'pr1', productCode: '20000002',
    productName: '乌线270g/60', spec: '270g/60', unit: '粒', batchNo: '20261228',
    qtyMilli: 10000, priceMilli: yuanToMilli(7), amountMilli: yuanToMilli(70),
    costPriceMilli: yuanToMilli(5), isGift: false, isKitComponent: false, kitParentId: '',
    shelf: 'A1', remark: '', ...overrides,
  };
}

function makeContext(overrides: Partial<PrintContext> = {}): PrintContext {
  return {
    ...defaultPrintContext(),
    doc: makeDoc(),
    items: [makeItem()],
    operatorName: '张三',
    auditorName: '李四',
    shipperName: '王五',
    driverName: '赵六',
    plateNumber: '粤B12345',
    bankAccount: '中国银行 6222 8888',
    receivedMilli: yuanToMilli(500),
    previousDebtMilli: yuanToMilli(120),
    ...overrides,
  };
}

describe('M3 中文打印模板引擎', () => {
  const ctx = makeContext();
  const rows = buildPrintRows(ctx);

  it('中文占位符正确取单据数据', () => {
    expect(fieldValue('单号', ctx)).toBe('XS2612280001');
    expect(fieldValue('单据日期', ctx)).toBe('2026-12-28');
    expect(fieldValue('客户名称', ctx)).toBe('');
    expect(fieldValue('制单人', ctx)).toBe('张三');
    expect(fieldValue('审核人', ctx)).toBe('李四');
    expect(fieldValue('车牌号', ctx)).toBe('粤B12345');
    expect(fieldValue('大写金额', ctx)).toContain('元');
  });

  it('欠款栏金额按 已收 / 前欠 / 累计 计算', () => {
    expect(fieldValue('本单未收', ctx)).toBe('200.00');
    expect(fieldValue('前欠金额', ctx)).toBe('120.00');
    expect(fieldValue('累计欠款', ctx)).toBe('320.00');
  });

  it('明细行字段按行取数', () => {
    const row = itemToRow(makeItem(), 0);
    expect(detailValue('明细.商品名称', row, 0)).toBe('乌线270g/60');
    expect(detailValue('明细.数量', row, 0)).toBe('10');
    expect(detailValue('明细.单价', row, 0)).toBe('7.00');
    expect(detailValue('明细.金额', row, 0)).toBe('70.00');
  });

  it('赠品在明细中带赠品标记', () => {
    const row = itemToRow(makeItem({ isGift: true, priceMilli: 0, amountMilli: 0 }), 0);
    expect(row['商品名称']).toContain('赠品');
  });

  it('渲染 HTML 含标题、单号与明细', () => {
    const config = buildTemplateConfig({ '标题文字': '商品销售单' });
    const html = renderPrintHtml(config, ctx, rows);
    expect(html).toContain('商品销售单');
    expect(html).toContain('XS2612280001');
    expect(html).toContain('乌线270g/60');
    expect(html).toContain('柒佰元整');
  });

  it('「不含售价」版本不输出单价与金额列', () => {
    const config = buildTemplateConfig({ '含售价': false });
    const html = renderPrintHtml(config, ctx, rows);
    expect(html).not.toContain('>单价<');
    expect(html).not.toContain('>金额<');
    expect(html).toContain('>数量<');
  });

  it('三联打印输出三份版式并带联次名称', () => {
    const config = buildTemplateConfig({
      '联次': COPY_PRESETS['三联'].map((c) => ({ ...c, 打印: true })),
    });
    const html = renderPrintHtml(config, ctx, rows);
    expect((html.match(/class="sheet"/g) ?? []).length).toBe(3);
    expect(html).toContain('存根');
    expect(html).toContain('客户');
    expect(html).toContain('财务');
  });

  it('只勾选部分联次时只输出对应联次', () => {
    const config = buildTemplateConfig({
      '联次': COPY_PRESETS['四联'].map((c) => ({ ...c, 打印: true })),
    });
    const html = renderPrintHtml(config, ctx, rows, { onlyCopies: ['客户'] });
    expect((html.match(/class="sheet"/g) ?? []).length).toBe(1);
    expect(html).toContain('客户');
  });

  it('明细固定行数会补足空白行', () => {
    const config = buildTemplateConfig({ '明细固定行数': 8 });
    const html = renderPrintHtml(config, ctx, rows);
    const body = html.split('<tbody>')[1].split('</tbody>')[0];
    expect((body.match(/<tr>/g) ?? []).length).toBe(8);
  });

  it('纸张与方向写入 @page 规则', () => {
    const config = buildTemplateConfig({ '纸张大小': 'A5', '纸张方向': '横向' });
    const html = renderPrintHtml(config, ctx, rows);
    expect(html).toContain('size: 210mm 148mm');
  });

  it('大写金额与欠款栏可关闭', () => {
    const config = buildTemplateConfig({ '显示大写金额': false, '显示欠款栏': false });
    const html = renderPrintHtml(config, ctx, rows);
    expect(html).not.toContain('柒佰元整');
    expect(html).not.toContain('累计欠款');
  });

  it('HTML 内容做转义处理', () => {
    expect(escapeHtml('<b>&"x"</b>')).toBe('&lt;b&gt;&amp;&quot;x&quot;&lt;/b&gt;');
  });

  it('页数按固定行数与明细数推算', () => {
    const config = buildTemplateConfig({ '明细固定行数': 10 });
    expect(computePageCount(config, 25)).toBe(3);
    expect(computePageCount(config, 0)).toBe(1);
    expect(rowsPerPage(config, 'first')).toBe(10);
  });

  it('报表模板可渲染表头与数据行', () => {
    const config = buildReportTemplateConfig(
      'product_list', '商品信息表·标准', '商品信息表', REPORT_COLUMNS.product_list,
    );
    const reportRows = [{
      '序号': '1', '商品编号': '20000002', '商品名称': '乌线270g/60', '规格型号': '270g/60',
      '单位': '粒', '数量': '10', '单价': '7.00', '金额': '70.00', '备注': '',
    }];
    const html = renderPrintHtml(config, makeContext({ doc: undefined, items: [] }), reportRows);
    expect(html).toContain('商品信息表');
    expect(html).toContain('乌线270g/60');
  });
});

describe('M3 打印模板仓储', () => {
  let accountId = '';

  beforeEach(async () => {
    await db.delete();
    await db.open();
    await ensureSeeded();
    const account = (await db.accountSets.toArray())[0];
    accountId = account.id;
  });

  it('首次初始化写入系统内置模板', async () => {
    const list = await listTemplates(accountId);
    expect(list.length).toBeGreaterThan(20);
    expect(list.some((t) => t.targetKey === 'sales')).toBe(true);
    expect(list.every((t) => t.isBuiltIn)).toBe(true);
  });

  it('取默认模板：内置优先，可切换为自建模板', async () => {
    const fallback = await getDefaultTemplate(accountId, 'sales');
    expect(fallback).not.toBeNull();
    const saved = await saveTemplate(accountId, {
      name: '我的销售单模板',
      targetKey: 'sales',
      config: buildTemplateConfig({ '模板名称': '我的销售单模板' }),
    });
    await setDefaultTemplate(accountId, saved.id);
    const now = await getDefaultTemplate(accountId, 'sales');
    expect(now?.id).toBe(saved.id);
  });

  it('另存为副本后可编辑，内置模板不可删除', async () => {
    const list = await listTemplates(accountId);
    const builtin = list.find((t) => t.isBuiltIn)!;
    const copy = await duplicateTemplate(builtin.id, '副本模板');
    expect(copy.isBuiltIn).toBe(false);
    await expect(deleteTemplate(builtin.id)).rejects.toThrow('内置模板不可删除');
    await deleteTemplate(copy.id);
  });

  it('编辑内置模板会另存为自建副本，内置原件保持不变', async () => {
    const list = await listTemplates(accountId);
    const builtin = list.find((t) => t.isBuiltIn)!;
    const saved = await saveTemplate(accountId, {
      id: builtin.id,
      name: builtin.name,
      targetKey: builtin.targetKey,
      config: buildTemplateConfig({ '模板名称': builtin.name, '标题文字': '改过的标题' }),
    });
    expect(saved.isBuiltIn).toBe(false);
    expect(saved.id).not.toBe(builtin.id);
    expect(saved.name).toContain('自定义');
    // 内置原件仍在，且未被改写
    const origin = await listTemplates(accountId);
    const stillBuiltin = origin.find((t) => t.id === builtin.id);
    expect(stillBuiltin).toBeDefined();
    expect(stillBuiltin?.isBuiltIn).toBe(true);
    expect(stillBuiltin?.config['标题文字']).not.toBe('改过的标题');
  });

  it('恢复默认后被改过的内置模板重新变回系统模板', async () => {
    const list = await listTemplates(accountId);
    const builtin = list.find((t) => t.isBuiltIn)!;
    await saveTemplate(accountId, {
      id: builtin.id,
      name: builtin.name,
      targetKey: builtin.targetKey,
      config: buildTemplateConfig({ '标题文字': '改过的标题' }),
    });
    await restoreBuiltInTemplates(accountId);
    const after = await listTemplates(accountId);
    const restored = after.find((t) => t.id === builtin.id);
    expect(restored?.isBuiltIn).toBe(true);
    expect(restored?.config['标题文字']).not.toBe('改过的标题');
    // 用户自建副本仍保留
    expect(after.some((t) => !t.isBuiltIn)).toBe(true);
  });

  it('模板导出为中文 JSON 并可再导入', async () => {
    const json = await exportTemplates(accountId);
    expect(json).toContain('模板名称');
    expect(json).toContain('纸张大小');
    const before = (await listTemplates(accountId)).length;
    const count = await importTemplates(accountId, json);
    expect(count).toBe(before);
    const after = (await listTemplates(accountId)).length;
    expect(after).toBe(before * 2);
  });

  it('导入非法内容时给出中文错误', async () => {
    await expect(importTemplates(accountId, 'not json')).rejects.toThrow('不是合法的 JSON');
  });

  it('恢复默认模板会重建内置模板并保留自建模板', async () => {
    await saveTemplate(accountId, {
      name: '保留模板', targetKey: 'sales', config: buildTemplateConfig(),
    });
    const count = await restoreBuiltInTemplates(accountId);
    expect(count).toBeGreaterThan(20);
    const list = await listTemplates(accountId);
    expect(list.some((t) => t.name === '保留模板')).toBe(true);
  });

  it('模板配置全部使用中文键', () => {
    const config: PrintTemplateConfig = buildTemplateConfig();
    const keys = Object.keys(config);
    expect(keys.every((k) => /[一-龥]/.test(k))).toBe(true);
  });
});

describe('打印导出与转义健壮性', () => {
  it('空元素会被自闭合，避免 SVG(foreignObject) 按 XML 解析失败', () => {
    const safe = toXmlSafeFragment('<colgroup><col style="width:5%"></colgroup><br><img src="x">');
    expect(safe).toContain('<col style="width:5%" />');
    expect(safe).toContain('<br />');
    expect(safe).toContain('<img src="x" />');
    expect(safe).not.toMatch(/<col [^>]*[^/]>/);
  });

  it('转义函数容忍非字符串值', () => {
    expect(escapeHtml(123)).toBe('123');
    expect(escapeHtml(null)).toBe('');
    expect(escapeHtml(undefined)).toBe('');
    expect(escapeHtml('<b>')).toBe('&lt;b&gt;');
  });

  it('渲染出的明细表包含自闭合的列定义', () => {
    const ctx = defaultPrintContext();
    const rows: PrintRow[] = [];
    const html = renderPrintHtml(buildTemplateConfig(), ctx, rows);
    const body = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i)?.[1] ?? '';
    expect(toXmlSafeFragment(body)).not.toMatch(/<col [^>]*[^/]>/);
  });
});
