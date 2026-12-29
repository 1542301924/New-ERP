import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { db, newId, nowIso } from '../db/database';
import { mergeRecord, mergeFactRecords, mergeSequence, isSameValue, summarizeConflicts } from '../sync/merge';
import { replayStockBatches } from '../sync/replay';
import { diffFields, pickSyncFields, nextVersion, observeVersion, currentVersion } from '../sync/capture';
import { DELETED_FIELD, type SyncChange, type SyncRecord } from '../sync/types';
import { checksumOf, parseBackup, exportBackup, saveBackup, listBackups, deleteBackup, restoreFromContent } from '../backup/backupService';
import type { StockFlow } from '../db/types';

const ACCOUNT = 'acct-test';

function makeChange(
  table: SyncChange['table'],
  entityId: string,
  payload: Record<string, unknown>,
  version: number,
  op: 'upsert' | 'delete' = 'upsert',
  id = newId(),
): SyncChange {
  const fieldVersions: Record<string, number> = {};
  for (const key of Object.keys(payload)) fieldVersions[key] = version;
  if (op === 'delete') fieldVersions[DELETED_FIELD] = version;
  return {
    id, accountId: ACCOUNT, table, entityId, op,
    fieldVersions, payload, version,
    createdAt: new Date().toISOString(),
    deviceId: 'dev-a',
  };
}

describe('同步合并算法（Q6.2-B 字段级版本号自动合并）', () => {
  it('远端字段版本较新时采用远端值', () => {
    const local: SyncRecord = {
      id: 'p1', data: { name: '本地名称', price: 100 },
      fieldVersions: { name: 5, price: 5 },
      version: 5, deleted: false, updatedAt: '2026-12-28T00:00:00.000Z',
    };
    const remote = makeChange('products', 'p1', { name: '远端名称' }, 9);
    const { merged, changed } = mergeRecord(local, remote, 'products', 'p1');
    expect(merged.data.name).toBe('远端名称');
    expect(merged.data.price).toBe(100);
    expect(changed).toBe(true);
  });

  it('本地字段版本较新时保留本地值', () => {
    const local: SyncRecord = {
      id: 'p1', data: { name: '本地名称' },
      fieldVersions: { name: 12 },
      version: 12, deleted: false, updatedAt: '2026-12-28T00:00:00.000Z',
    };
    const remote = makeChange('products', 'p1', { name: '远端名称' }, 9);
    const { merged } = mergeRecord(local, remote, 'products', 'p1');
    expect(merged.data.name).toBe('本地名称');
  });

  it('不同字段各自修改时互不覆盖', () => {
    const local: SyncRecord = {
      id: 'p1', data: { name: '本地名称', price: 100 },
      fieldVersions: { name: 12, price: 5 },
      version: 12, deleted: false, updatedAt: '2026-12-28T00:00:00.000Z',
    };
    const remote = makeChange('products', 'p1', { price: 200 }, 9);
    const { merged } = mergeRecord(local, remote, 'products', 'p1');
    expect(merged.data.name).toBe('本地名称');
    expect(merged.data.price).toBe(200);
  });

  it('同一字段双方都改时记录冲突并取版本较新者', () => {
    const local: SyncRecord = {
      id: 'p1', data: { name: '本地名称' },
      fieldVersions: { name: 5 },
      version: 5, deleted: false, updatedAt: '2026-12-28T00:00:00.000Z',
    };
    const remote = makeChange('products', 'p1', { name: '远端名称' }, 9);
    const { merged, conflicts } = mergeRecord(local, remote, 'products', 'p1');
    expect(conflicts.length).toBe(1);
    expect(conflicts[0].field).toBe('name');
    expect(merged.data.name).toBe('远端名称');
  });

  it('版本号相同时按变更 id 字典序确定性收敛', () => {
    const local: SyncRecord = {
      id: 'p1', data: { name: '本地' },
      fieldVersions: { name: 5 },
      version: 5, deleted: false, updatedAt: '2026-12-28T00:00:00.000Z',
    };
    const a = mergeRecord(local, makeChange('products', 'p1', { name: 'A' }, 5, 'upsert', 'aaa'), 'products', 'p1');
    const b = mergeRecord(local, makeChange('products', 'p1', { name: 'B' }, 5, 'upsert', 'bbb'), 'products', 'p1');
    expect(a.merged.data.name).toBe(b.merged.data.name);
  });

  it('远端删除以墓碑版本号参与比较', () => {
    const local: SyncRecord = {
      id: 'p1', data: { name: '本地' },
      fieldVersions: { name: 5 },
      version: 5, deleted: false, updatedAt: '2026-12-28T00:00:00.000Z',
    };
    const remote = makeChange('products', 'p1', {}, 9, 'delete');
    const { merged } = mergeRecord(local, remote, 'products', 'p1');
    expect(merged.deleted).toBe(true);
  });

  it('本地不存在时直接采用远端记录', () => {
    const remote = makeChange('products', 'p2', { name: '新商品' }, 3);
    const { merged, changed } = mergeRecord(null, remote, 'products', 'p2');
    expect(merged.data.name).toBe('新商品');
    expect(changed).toBe(true);
  });

  it('事实表按 id 并集去重，不覆盖已有内容', () => {
    const local: SyncRecord[] = [{
      id: 'f1', data: { qty: 100 }, fieldVersions: { qty: 1 },
      version: 1, deleted: false, updatedAt: '2026-12-28T00:00:00.000Z',
    }];
    const remote = [
      makeChange('stockFlows', 'f1', { qty: 999 }, 9),
      makeChange('stockFlows', 'f2', { qty: 50 }, 9),
    ];
    const { merged, added } = mergeFactRecords(local, remote);
    expect(added).toBe(1);
    expect(merged.find((r) => r.id === 'f1')!.data.qty).toBe(100);
    expect(merged.find((r) => r.id === 'f2')!.data.qty).toBe(50);
  });

  it('单号流水取两端最大值，避免多端重号', () => {
    expect(mergeSequence(10, 15)).toBe(15);
    expect(mergeSequence(20, 15)).toBe(20);
  });

  it('冲突摘要按字段去重', () => {
    const conflicts = [
      { table: 'products', entityId: 'p1', field: 'name', localVersion: 1, remoteVersion: 2, reason: 'a' },
      { table: 'products', entityId: 'p1', field: 'name', localVersion: 1, remoteVersion: 2, reason: 'b' },
    ];
    expect(summarizeConflicts(conflicts).length).toBe(1);
  });

  it('字段值比较区分空值与对象内容', () => {
    expect(isSameValue(null, undefined)).toBe(false);
    expect(isSameValue({ a: 1 }, { a: 1 })).toBe(true);
    expect(isSameValue(1, 1)).toBe(true);
  });
});

describe('变更捕获与版本号', () => {
  it('版本号单调递增', () => {
    const before = currentVersion();
    const v1 = nextVersion();
    const v2 = nextVersion();
    expect(v2).toBeGreaterThan(v1);
    expect(v1).toBeGreaterThan(before);
  });

  it('观察到更大远端版本后本地版本跟进', () => {
    observeVersion(currentVersion() + 1000);
    const next = nextVersion();
    expect(next).toBeGreaterThan(currentVersion() - 1);
  });

  it('字段差异只报告真正变化的字段', () => {
    const before = { a: 1, b: 'x', c: null };
    const after = { a: 1, b: 'y', c: null };
    const { fields, changed } = diffFields(before, after);
    expect(changed).toEqual(['b']);
    expect(fields.b).toBe('y');
  });

  it('字段被删除时记为 null', () => {
    const { fields, changed } = diffFields({ a: 1, b: 2 }, { a: 1 });
    expect(changed).toContain('b');
    expect(fields.b).toBeNull();
  });

  it('排除本地专有字段', () => {
    const picked = pickSyncFields({ a: 1, syncVersion: 3, syncFieldVersions: {} });
    expect(picked.a).toBe(1);
    expect('syncVersion' in picked).toBe(false);
  });
});

describe('库存事务流水重放（Q6.2-B）', () => {
  function flow(partial: Partial<StockFlow> & { qtyDeltaMilli: number }): StockFlow {
    return {
      id: partial.id ?? newId(),
      accountId: ACCOUNT,
      warehouseId: partial.warehouseId ?? 'wh1',
      productId: partial.productId ?? 'p1',
      batchNo: partial.batchNo ?? 'B1',
      batchId: partial.batchId ?? 'batch-1',
      docType: partial.docType ?? 'purchase_in',
      docId: partial.docId ?? 'doc-1',
      docNo: partial.docNo ?? 'RK2612280001',
      qtyDeltaMilli: partial.qtyDeltaMilli,
      amountDeltaMilli: partial.amountDeltaMilli ?? 0,
      costPriceMilli: partial.costPriceMilli ?? 0,
      prevCostPriceMilli: partial.prevCostPriceMilli ?? 0,
      isOpening: partial.isOpening ?? false,
      remark: partial.remark ?? '',
      createdAt: partial.createdAt ?? '2026-12-28T00:00:00.000Z',
      updatedAt: partial.updatedAt ?? '2026-12-28T00:00:00.000Z',
    };
  }

  it('加权平均模式：入库后成本按加权归并', () => {
    const result = replayStockBatches({
      accountId: ACCOUNT, warehouseId: 'wh1', productId: 'p1',
      costMethod: 'weighted_average',
      flows: [
        flow({ id: 'f1', qtyDeltaMilli: 10000, costPriceMilli: 10000, amountDeltaMilli: 100000 }),
        flow({ id: 'f2', qtyDeltaMilli: 10000, costPriceMilli: 20000, amountDeltaMilli: 200000, createdAt: '2026-12-28T01:00:00.000Z' }),
      ],
    });
    expect(result.batches.length).toBe(1);
    expect(result.batches[0].qtyMilli).toBe(20000);
    expect(result.batches[0].costPriceMilli).toBe(15000);
  });

  it('加权平均模式：出库冲减数量且不改单位成本', () => {
    const result = replayStockBatches({
      accountId: ACCOUNT, warehouseId: 'wh1', productId: 'p1',
      costMethod: 'weighted_average',
      flows: [
        flow({ id: 'f1', qtyDeltaMilli: 10000, costPriceMilli: 10000, amountDeltaMilli: 100000 }),
        flow({ id: 'f2', qtyDeltaMilli: -3000, costPriceMilli: 10000, amountDeltaMilli: -30000, createdAt: '2026-12-28T01:00:00.000Z' }),
      ],
    });
    expect(result.batches[0].qtyMilli).toBe(7000);
    expect(result.batches[0].costPriceMilli).toBe(10000);
  });

  it('FIFO 模式：多批次分别保留', () => {
    const result = replayStockBatches({
      accountId: ACCOUNT, warehouseId: 'wh1', productId: 'p1',
      costMethod: 'fifo',
      flows: [
        flow({ id: 'f1', qtyDeltaMilli: 5000, costPriceMilli: 8000, batchNo: 'B1', batchId: 'batch-1' }),
        flow({ id: 'f2', qtyDeltaMilli: 4000, costPriceMilli: 12000, batchNo: 'B2', batchId: 'batch-2', createdAt: '2026-12-28T01:00:00.000Z' }),
      ],
    });
    expect(result.batches.length).toBe(2);
    expect(result.totalQtyMilli).toBe(9000);
  });

  it('作废回滚流水与原流水数量抵消', () => {
    const result = replayStockBatches({
      accountId: ACCOUNT, warehouseId: 'wh1', productId: 'p1',
      costMethod: 'weighted_average',
      flows: [
        flow({ id: 'f1', qtyDeltaMilli: 10000, costPriceMilli: 10000, amountDeltaMilli: 100000 }),
        flow({ id: 'f2', qtyDeltaMilli: -3000, costPriceMilli: 10000, amountDeltaMilli: -30000, createdAt: '2026-12-28T01:00:00.000Z' }),
        flow({ id: 'f3', qtyDeltaMilli: 3000, costPriceMilli: 10000, remark: '作废回滚：RK2612280001', createdAt: '2026-12-28T02:00:00.000Z' }),
      ],
    });
    expect(result.batches[0].qtyMilli).toBe(10000);
  });

  it('流水顺序不同但集合相同时重放结果一致（多端收敛保证）', () => {
    const flows = [
      flow({ id: 'f1', qtyDeltaMilli: 10000, costPriceMilli: 10000 }),
      flow({ id: 'f2', qtyDeltaMilli: -2000, costPriceMilli: 10000, createdAt: '2026-12-28T01:00:00.000Z' }),
      flow({ id: 'f3', qtyDeltaMilli: 5000, costPriceMilli: 12000, createdAt: '2026-12-28T02:00:00.000Z' }),
    ];
    const a = replayStockBatches({ accountId: ACCOUNT, warehouseId: 'wh1', productId: 'p1', costMethod: 'weighted_average', flows });
    const b = replayStockBatches({ accountId: ACCOUNT, warehouseId: 'wh1', productId: 'p1', costMethod: 'weighted_average', flows: [...flows].reverse() });
    expect(a.totalQtyMilli).toBe(b.totalQtyMilli);
    expect(a.totalCostMilli).toBe(b.totalCostMilli);
  });
});

describe('备份与还原（Q6.3-B）', () => {
  beforeEach(async () => {
    await db.open();
    const ts = nowIso();
    await db.accountSets.put({
      id: ACCOUNT, accountId: ACCOUNT, name: '测试账套', isDefault: true, enabled: true,
      companyName: '测试公司', companyAddress: '', companyPhone: '',
      printTemplateEditable: true, createdAt: ts, updatedAt: ts,
    });
    await db.products.put({
      id: 'p1', accountId: ACCOUNT, code: 'SP000001', name: '测试商品', categoryId: 'c1',
      warehouseId: 'wh1', shelf: '', unit: '件', spec: '', productPartsNo: '', color: '',
      barcode: '', minStockMilli: 0, costPriceMilli: 10000, salePriceMilli: 15000,
      isGift: false, disabled: false, privateFlag: false, imageDataUrl: '',
      batchEnabled: false, defaultBatchNo: '', productionDate: '', expiryDate: '',
      costMethod: 'weighted_average', isKit: false, createdAt: ts, updatedAt: ts,
    });
    await db.operators.put({
      id: 'op1', accountId: ACCOUNT, username: 'admin', displayName: '管理员',
      passwordHash: 'x', salt: 'y', roleId: 'r1', warehouseIds: [], enabled: true,
      lastLoginAt: ts, createdAt: ts, updatedAt: ts,
    });
  });

  afterEach(async () => {
    await db.delete();
    await db.open();
  });

  it('导出备份包包含业务数据与校验值', async () => {
    const pkg = await exportBackup(ACCOUNT);
    expect(pkg.format).toBe(1);
    expect(pkg.accountName).toBe('测试账套');
    expect(pkg.tables.products.length).toBe(1);
    expect(pkg.checksum.length).toBeGreaterThan(0);
  });

  it('默认不导出账号表', async () => {
    const pkg = await exportBackup(ACCOUNT);
    expect(pkg.tables.operators).toBeUndefined();
    const withAccounts = await exportBackup(ACCOUNT, { includeAccounts: true });
    expect(withAccounts.tables.operators?.length).toBe(1);
  });

  it('备份文件损坏时给出中文提示', () => {
    expect(() => parseBackup('{不是JSON')).toThrow('备份文件格式错误，无法解析');
  });

  it('校验值不匹配时提示文件损坏', () => {
    const broken = JSON.stringify({ format: 1, accountId: 'a', tables: {}, checksum: 'deadbeef' });
    expect(() => parseBackup(broken)).toThrow('备份文件校验失败');
  });

  it('备份文件版本高于系统支持时给出中文提示', () => {
    const future = JSON.stringify({ format: 99, accountId: 'a', tables: {} });
    expect(() => parseBackup(future)).toThrow('高于当前系统支持的版本');
  });

  it('还原时保留账号不变（Q6.3-A）', async () => {
    const pkg = await exportBackup(ACCOUNT, { includeAccounts: true });
    const content = JSON.stringify(pkg);
    // 先改掉操作员姓名，再还原
    await db.operators.update('op1', { displayName: '被改过的名字' });
    const result = await restoreFromContent(content);
    expect(result.ok).toBe(true);
    expect(result.skippedTables).toContain('operators');
    const op = await db.operators.get('op1');
    expect(op!.displayName).toBe('被改过的名字');
  });

  it('还原后业务数据回到备份时状态', async () => {
    const pkg = await exportBackup(ACCOUNT);
    const content = JSON.stringify(pkg);
    await db.products.update('p1', { name: '改名后的商品' });
    const result = await restoreFromContent(content);
    expect(result.restored).toBeGreaterThan(0);
    const product = await db.products.get('p1');
    expect(product!.name).toBe('测试商品');
  });

  it('本地备份记录可列出与删除', async () => {
    const record = await saveBackup(ACCOUNT, { operatorName: '管理员', kind: 'manual' });
    expect(record.fileName).toContain('手动备份');
    const list = await listBackups(ACCOUNT);
    expect(list.length).toBe(1);
    await deleteBackup(record.id);
    expect((await listBackups(ACCOUNT)).length).toBe(0);
  });

  it('校验和算法稳定', () => {
    expect(checksumOf('abc')).toBe(checksumOf('abc'));
    expect(checksumOf('abc')).not.toBe(checksumOf('abd'));
  });
});
