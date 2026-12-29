import { db, newId, nowIso } from '../database';
import { recordChange, recordUpdate } from '../../sync/capture';
import { listByAccount } from './masterData';
import type { PrintTemplateConfig } from '../../print/config';
import {
  BUILT_IN_TEMPLATES, buildReportTemplateConfig, buildTemplateConfig, COPY_PRESETS, REPORT_COLUMNS,
} from '../../print/presets';
import type { PrintTemplate } from '../types';

/** 内置模板 id 规则：builtIn_账套id_模板键 */
function builtInId(accountId: string, key: string): string {
  return `builtIn_${accountId}_${key}`;
}

/** 报表类内置模板定义 */
const BUILT_IN_REPORTS: Array<{ key: string; name: string; target: string; title: string; columns: string }> = [
  { key: 'purchase_summary_all', name: '进销存汇总表·标准', target: 'purchase_summary_all', title: '进销存汇总表', columns: 'purchase_summary_all' },
  { key: 'gross_summary', name: '销售毛利汇总表·标准', target: 'gross_summary', title: '销售毛利汇总表', columns: 'gross_summary' },
  { key: 'cost_summary', name: '发货成本汇总表·标准', target: 'cost_summary', title: '发货成本汇总表', columns: 'purchase_summary_all' },
  { key: 'purchase_detail', name: '进销存明细表·标准', target: 'purchase_detail', title: '进销存明细表', columns: 'purchase_summary_all' },
  { key: 'outbound_summary', name: '出库统计表·标准', target: 'purchase_summary', title: '出库统计表', columns: 'purchase_summary_all' },
  { key: 'return_summary', name: '退库统计表·标准', target: 'return_summary', title: '退库统计表', columns: 'purchase_summary_all' },
  { key: 'stock_query', name: '库存查询表·标准', target: 'stock_query', title: '库存查询表', columns: 'purchase_summary_all' },
  { key: 'stock_alarm', name: '库存报警表·标准', target: 'stock_alarm', title: '库存报警表', columns: 'purchase_summary_all' },
  { key: 'receivable', name: '应收帐表·标准', target: 'receivable', title: '应收帐表', columns: 'receivable' },
  { key: 'payable', name: '应付帐表·标准', target: 'payable', title: '应付帐表', columns: 'receivable' },
  { key: 'receipt_list', name: '收款登记表·标准', target: 'receipt_list', title: '收款登记表', columns: 'receivable' },
  { key: 'payment_list', name: '付款登记表·标准', target: 'payment_list', title: '付款登记表', columns: 'receivable' },
  { key: 'product_list', name: '商品信息表·标准', target: 'product_list', title: '商品信息表', columns: 'product_list' },
  { key: 'supplier_list', name: '供货商信息表·标准', target: 'supplier_list', title: '供货商信息表', columns: 'receivable' },
  { key: 'customer_list', name: '客户信息表·标准', target: 'customer_list', title: '客户信息表', columns: 'receivable' },
  { key: 'stocktaking', name: '库存盘点单·标准', target: 'stocktaking', title: '库存盘点单', columns: 'purchase_summary_all' },
];

/** 首次使用时写入系统内置模板（已存在则跳过） */
export async function ensureBuiltInTemplates(accountId: string): Promise<void> {
  const existing = await db.printTemplates.where('accountId').equals(accountId).count();
  if (existing > 0) return;
  const ts = nowIso();
  const rows: PrintTemplate[] = [];
  for (const t of BUILT_IN_TEMPLATES) {
    rows.push({
      id: builtInId(accountId, t.key), accountId, name: t.name, targetKey: t.config['单据类型'],
      config: t.config, isBuiltIn: true, isDefault: false, createdAt: ts, updatedAt: ts,
    });
  }
  for (const r of BUILT_IN_REPORTS) {
    const columns = REPORT_COLUMNS[r.columns] ?? REPORT_COLUMNS.purchase_summary_all;
    const config = buildReportTemplateConfig(r.target, r.name, r.title, columns);
    rows.push({
      id: builtInId(accountId, r.key), accountId, name: r.name, targetKey: r.target,
      config, isBuiltIn: true, isDefault: false, createdAt: ts, updatedAt: ts,
    });
  }
  await db.printTemplates.bulkPut(rows);
}

/** 某帐套的全部模板 */
export async function listTemplates(accountId: string): Promise<PrintTemplate[]> {
  const rows = await listByAccount<PrintTemplate>(db.printTemplates, accountId);
  return rows.sort((a, b) => a.targetKey.localeCompare(b.targetKey) || a.name.localeCompare(b.name, 'zh'));
}

/** 按目标键取模板（默认模板优先） */
export async function listTemplatesByTarget(accountId: string, targetKey: string): Promise<PrintTemplate[]> {
  const rows = await listTemplates(accountId);
  return rows.filter((t) => t.targetKey === targetKey);
}

/** 取某目标的默认模板；没有则取第一个内置模板；再没有返回 null */
export async function getDefaultTemplate(accountId: string, targetKey: string): Promise<PrintTemplate | null> {
  const rows = await listTemplatesByTarget(accountId, targetKey);
  if (rows.length === 0) return null;
  return rows.find((t) => t.isDefault) ?? rows.find((t) => t.isBuiltIn) ?? rows[0];
}

/** 取某目标用于打印的模板（优先默认模板，其次内置模板，最后任意模板） */
export async function getPrintTemplate(accountId: string, targetKey: string): Promise<PrintTemplate | null> {
  return getDefaultTemplate(accountId, targetKey);
}

/**
 * 保存（新增或更新）模板。
 *
 * 内置模板不可被覆盖：编辑内置模板时自动另存为自建副本（换新 id），
 * 内置原件保持不变，「恢复默认」才能把系统模板还原回去。
 */
export async function saveTemplate(
  accountId: string,
  input: { id?: string; name: string; targetKey: string; config: PrintTemplateConfig; isDefault?: boolean },
): Promise<PrintTemplate> {
  if (!input.name.trim()) throw new Error('模板名称不能为空');
  const ts = nowIso();
  const existing = input.id ? await db.printTemplates.get(input.id) : undefined;
  const fromBuiltIn = existing?.isBuiltIn === true;
  const id = input.id && !fromBuiltIn ? input.id : newId();
  const rawName = input.name.trim();
  const name = fromBuiltIn && rawName === existing?.name ? `${rawName}（自定义）` : rawName;
  const row: PrintTemplate = {
    id, accountId,
    name,
    targetKey: input.targetKey,
    config: input.config,
    isBuiltIn: false,
    isDefault: input.isDefault ?? existing?.isDefault ?? false,
    createdAt: existing?.createdAt ?? ts,
    updatedAt: ts,
  };
  await db.transaction('rw', [db.printTemplates, db.syncChanges, db.syncMeta], async () => {
    await db.printTemplates.put(row);
    await recordChange(accountId, 'printTemplates', row.id, row as unknown as Record<string, unknown>, 'upsert');
    if (row.isDefault) await clearOtherDefaults(accountId, row.targetKey, id);
  });
  return row;
}

/** 另存为新模板 */
export async function duplicateTemplate(
  id: string, newName?: string,
): Promise<PrintTemplate> {
  const src = await db.printTemplates.get(id);
  if (!src) throw new Error('模板不存在');
  const ts = nowIso();
  const row: PrintTemplate = {
    ...src,
    id: newId(),
    name: newName?.trim() || `${src.name}（副本）`,
    isBuiltIn: false,
    isDefault: false,
    createdAt: ts,
    updatedAt: ts,
  };
  await db.transaction('rw', [db.printTemplates, db.syncChanges, db.syncMeta], async () => {
    await db.printTemplates.put(row);
    await recordChange(row.accountId, 'printTemplates', row.id, row as unknown as Record<string, unknown>, 'upsert');
  });
  return row;
}

/** 删除模板（内置模板不可删除） */
export async function deleteTemplate(id: string): Promise<void> {
  const row = await db.printTemplates.get(id);
  if (!row) return;
  if (row.isBuiltIn) throw new Error('系统内置模板不可删除，可先「另存为」再修改');
  await db.transaction('rw', [db.printTemplates, db.syncChanges, db.syncMeta], async () => {
    await db.printTemplates.delete(id);
    await recordChange(row.accountId, 'printTemplates', id, {}, 'delete');
  });
}

/** 设为该目标的默认模板 */
export async function setDefaultTemplate(accountId: string, id: string): Promise<void> {
  const row = await db.printTemplates.get(id);
  if (!row) throw new Error('模板不存在');
  await db.transaction('rw', [db.printTemplates, db.syncChanges, db.syncMeta], async () => {
    await clearOtherDefaults(accountId, row.targetKey, id);
    await db.printTemplates.update(id, { isDefault: true, updatedAt: nowIso() });
    await recordUpdate(accountId, 'printTemplates', id, { isDefault: true });
  });
}

async function clearOtherDefaults(accountId: string, targetKey: string, keepId: string): Promise<void> {
  const rows = await db.printTemplates.where('accountId').equals(accountId).toArray();
  const others = rows.filter((r) => r.targetKey === targetKey && r.id !== keepId && r.isDefault);
  for (const o of others) {
    await db.printTemplates.update(o.id, { isDefault: false });
    await recordUpdate(accountId, 'printTemplates', o.id, { isDefault: false });
  }
}

/** 导出模板（JSON，中文键，便于备份与传递） */
export async function exportTemplates(accountId: string): Promise<string> {
  const rows = await listTemplates(accountId);
  const payload = {
    导出时间: nowIso(),
    帐套: accountId,
    模板数量: rows.length,
    模板: rows.map((r) => ({
      模板名称: r.name,
      适用单据: r.targetKey,
      是否内置: r.isBuiltIn,
      配置: r.config,
    })),
  };
  return JSON.stringify(payload, null, 2);
}

/** 导入模板（返回导入数量） */
export async function importTemplates(accountId: string, json: string): Promise<number> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('导入文件不是合法的 JSON 格式');
  }
  const data = parsed as { 模板?: Array<{ 模板名称?: string; 适用单据?: string; 配置?: PrintTemplateConfig }> };
  const list = Array.isArray(data.模板) ? data.模板 : [];
  if (list.length === 0) throw new Error('导入文件中没有找到模板数据');
  const ts = nowIso();
  const rows: PrintTemplate[] = [];
  for (const item of list) {
    if (!item.配置 || !item.模板名称) continue;
    rows.push({
      id: newId(), accountId,
      name: item.模板名称,
      targetKey: item.适用单据 ?? 'sales',
      config: item.配置,
      isBuiltIn: false,
      isDefault: false,
      createdAt: ts,
      updatedAt: ts,
    });
  }
  if (rows.length === 0) throw new Error('导入的模板缺少必要的配置内容');
  await db.printTemplates.bulkPut(rows);
  return rows.length;
}

/** 恢复系统默认模板：重建全部内置模板（保留用户自建模板） */
export async function restoreBuiltInTemplates(accountId: string): Promise<number> {
  const rows = await db.printTemplates.where('accountId').equals(accountId).toArray();
  // 被改过的内置模板（历史数据里 id 仍为内置 id）换成新 id，避免覆盖系统模板原件
  const userRows: PrintTemplate[] = rows
    .filter((r) => !r.isBuiltIn)
    .map((r) => {
      if (!r.id.startsWith('builtIn_')) return r;
      const name = r.name.includes('（自定义）') ? r.name : `${r.name}（自定义）`;
      return { ...r, id: newId(), name, updatedAt: nowIso() };
    });
  await db.printTemplates.where('accountId').equals(accountId).filter((r) => r.isBuiltIn).delete();
  const ts = nowIso();
  const built: PrintTemplate[] = [];
  for (const t of BUILT_IN_TEMPLATES) {
    built.push({
      id: builtInId(accountId, t.key), accountId, name: t.name, targetKey: t.config['单据类型'],
      config: t.config, isBuiltIn: true, isDefault: false, createdAt: ts, updatedAt: ts,
    });
  }
  for (const r of BUILT_IN_REPORTS) {
    const columns = REPORT_COLUMNS[r.columns] ?? REPORT_COLUMNS.purchase_summary_all;
    const config = buildReportTemplateConfig(r.target, r.name, r.title, columns);
    built.push({
      id: builtInId(accountId, r.key), accountId, name: r.name, targetKey: r.target,
      config, isBuiltIn: true, isDefault: false, createdAt: ts, updatedAt: ts,
    });
  }
  await db.printTemplates.bulkPut(built);
  await db.printTemplates.bulkPut(userRows);
  return built.length;
}

/** 生成一份空白模板（模板编辑器「新建」用） */
export function emptyTemplateConfig(targetKey: string, title: string): PrintTemplateConfig {
  return buildTemplateConfig({
    '模板名称': `${title}·新模板`,
    '单据类型': targetKey,
    '标题文字': title,
    '联次': COPY_PRESETS['三联'].map((c) => ({ ...c, 打印: true })),
  });
}
