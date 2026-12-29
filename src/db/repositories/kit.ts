import { db, newId, nowIso } from '../database';
import { recordCreate, recordUpdate } from '../../sync/capture';
import { listByAccount } from './masterData';
import type { KitComponent, Product } from '../types';

export interface KitComponentInput {
  componentProductId: string;
  /** 单套套件需要的子件数量 */
  qtyMilli: number;
}

/** 设置商品的套件标识与 BOM */
export async function saveKit(
  accountId: string,
  kitProductId: string,
  components: KitComponentInput[],
  operatorId: string,
  operatorName: string,
): Promise<void> {
  const kit = await db.products.get(kitProductId);
  if (!kit || kit.accountId !== accountId) throw new Error('套件商品不存在');
  if (components.length === 0) throw new Error('套件至少需要一个子件');
  const ids = components.map((c) => c.componentProductId);
  if (new Set(ids).size !== ids.length) throw new Error('同一子件不能重复添加');
  for (const id of ids) {
    if (id === kitProductId) throw new Error('套件不能包含自身');
    const child = await db.products.get(id);
    if (!child || child.accountId !== accountId) throw new Error('子件商品不存在');
    if (child.isKit) throw new Error('子件不能是套件');
  }
  for (const item of components) {
    if (!Number.isFinite(item.qtyMilli) || item.qtyMilli <= 0) throw new Error('子件数量必须大于 0');
  }

  await db.transaction('rw', [db.kitComponents, db.products, db.auditLogs, db.syncChanges, db.syncMeta], async () => {
    const ts = nowIso();
    await db.kitComponents.where('[accountId+kitProductId]').equals([accountId, kitProductId]).delete();
    for (const item of components) {
      const row: KitComponent = {
        id: newId(), accountId, kitProductId, componentProductId: item.componentProductId,
        qtyMilli: Math.round(item.qtyMilli), createdAt: ts, updatedAt: ts,
      };
      await db.kitComponents.put(row);
      await recordCreate(accountId, 'kitComponents', row.id, row as unknown as Record<string, unknown>);
    }
    await db.products.update(kitProductId, { isKit: true, updatedAt: ts });
    await recordUpdate(accountId, 'products', kitProductId, { isKit: true });
    await db.auditLogs.put({
      id: newId(), accountId, operatorId, operatorName, action: '维护套件BOM', targetType: '商品',
      targetId: kitProductId, detail: `${kit.code} ${kit.name}`, ip: '本机', createdAt: ts, updatedAt: ts,
    });
  });
}

/** 取消套件标识并清除 BOM */
export async function clearKit(
  accountId: string, kitProductId: string, operatorId: string, operatorName: string,
): Promise<void> {
  const kit = await db.products.get(kitProductId);
  if (!kit || kit.accountId !== accountId) throw new Error('商品不存在');
  await db.transaction('rw', [db.kitComponents, db.products, db.auditLogs, db.syncChanges, db.syncMeta], async () => {
    const ts = nowIso();
    await db.kitComponents.where('[accountId+kitProductId]').equals([accountId, kitProductId]).delete();
    await db.products.update(kitProductId, { isKit: false, updatedAt: ts });
    await recordUpdate(accountId, 'products', kitProductId, { isKit: false });
    await db.auditLogs.put({
      id: newId(), accountId, operatorId, operatorName, action: '取消套件', targetType: '商品',
      targetId: kitProductId, detail: `${kit.code} ${kit.name}`, ip: '本机', createdAt: ts, updatedAt: ts,
    });
  });
}

/** 套件明细（含子件商品信息） */
export async function listKitDetails(accountId: string): Promise<Array<{
  kit: Product; components: Array<KitComponent & { product: Product | undefined }>;
}>> {
  const kits = (await listByAccount<Product>(db.products, accountId)).filter((p) => p.isKit);
  const result = [];
  for (const kit of kits) {
    const components = await db.kitComponents
      .where('[accountId+kitProductId]')
      .equals([accountId, kit.id])
      .toArray();
    const details = [];
    for (const comp of components) {
      details.push({ ...comp, product: await db.products.get(comp.componentProductId) });
    }
    result.push({ kit, components: details });
  }
  return result;
}
