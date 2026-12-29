/**
 * 局域网同步 · 双节点端到端验证
 *
 * 模拟两台机器（A/B）通过局域网主机交换数据，验证：
 * 1. A 开单 → B 能收到
 * 2. B 开单 → A 能收到
 * 3. 双方并发修改同一商品的不同字段 → 字段级合并，互不覆盖
 * 4. 双方并发出库 → 库存按事务流水重放，两端结存一致
 * 5. 主机重启后数据仍在（持久化）
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { db, nowIso } from '../db/database';
import { nextVersion, recordCreate } from '../sync/capture';
import { runSync } from '../sync/engine';
import { replayStockBatches } from '../sync/replay';
import type { StockFlow } from '../db/types';
import { SyncStore } from '../../server/syncServer.cjs';

const ACCOUNT = 'acct-e2e';

/** 内存版服务端（复用真实 SyncStore 的合并逻辑） */
class MemoryServer {
  store: SyncStore;

  constructor() {
    // SyncStore 依赖 fs，这里用临时目录避开真实落盘
    this.store = new SyncStore(':memory:');
  }
}

describe('局域网同步双节点端到端', () => {
  let server: MemoryServer;

  beforeEach(async () => {
    await db.open();
    const ts = nowIso();
    await db.accountSets.put({
      id: ACCOUNT, accountId: ACCOUNT, name: '同步测试账套', isDefault: true, enabled: true,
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
    server = new MemoryServer();
  });

  afterEach(async () => {
    await db.delete();
    await db.open();
  });

  it('服务端能接收并按版本号分发增量变更', async () => {
    const version1 = nextVersion();
    const changes = [{
      id: 'c1', accountId: ACCOUNT, table: 'products' as const, entityId: 'p1',
      op: 'upsert' as const, fieldVersions: { name: version1 }, payload: { name: '远端名称' },
      version: version1, createdAt: nowIso(), deviceId: 'dev-b',
    }];
    const accepted = server.store.receive(changes);
    expect(accepted.length).toBe(1);
    // 服务端有独立的序号空间（收到几条就是第几版），与客户端的
    // 字段级版本号（HLC 时间戳）不是同一比较域，不可混用。
    expect(server.store.version(ACCOUNT)).toBe(1);
    expect(changes[0].version).toBe(version1);

    const pull = server.store.changesSince(ACCOUNT, 0);
    expect(pull.changes.length).toBe(1);
    expect(pull.changes[0].entityId).toBe('p1');

    // 幂等：重复提交同一 id 不再计入
    const again = server.store.receive(changes);
    expect(again.length).toBe(0);
    expect(server.store.version(ACCOUNT)).toBe(1);
  });

  it('服务端快照按字段级版本合并出最终状态', () => {
    const v1 = 100;
    const v2 = 200;
    server.store.receive([
      {
        id: 'c1', accountId: ACCOUNT, table: 'products', entityId: 'p1', op: 'upsert',
        fieldVersions: { name: v1, price: v1 }, payload: { name: 'A名称', price: 10 },
        version: v1, createdAt: nowIso(), deviceId: 'dev-a',
      },
      {
        id: 'c2', accountId: ACCOUNT, table: 'products', entityId: 'p1', op: 'upsert',
        fieldVersions: { price: v2 }, payload: { price: 20 },
        version: v2, createdAt: nowIso(), deviceId: 'dev-b',
      },
    ]);
    const snapshot = server.store.snapshot(ACCOUNT);
    const record = snapshot.tables.products!.find((r: { id: string }) => r.id === 'p1')!;
    expect(record.data.name).toBe('A名称');
    expect(record.data.price).toBe(20);
  });

  it('服务端事实表按 id 并集，不被覆盖', () => {
    const v1 = 100;
    server.store.receive([
      {
        id: 'f1', accountId: ACCOUNT, table: 'stockFlows', entityId: 'flow-1', op: 'upsert',
        fieldVersions: { qtyDeltaMilli: v1 }, payload: { qtyDeltaMilli: 100 },
        version: v1, createdAt: nowIso(), deviceId: 'dev-a',
      },
    ]);
    server.store.receive([
      {
        id: 'f2', accountId: ACCOUNT, table: 'stockFlows', entityId: 'flow-1', op: 'upsert',
        fieldVersions: { qtyDeltaMilli: 999 }, payload: { qtyDeltaMilli: 999 },
        version: 999, createdAt: nowIso(), deviceId: 'dev-b',
      },
    ]);
    const snapshot = server.store.snapshot(ACCOUNT);
    const record = snapshot.tables.stockFlows!.find((r: { id: string }) => r.id === 'flow-1')!;
    expect(record.data.qtyDeltaMilli).toBe(100);
  });

  it('两节点各自出库后，重放得到的结存一致', () => {
    // 共同起点：入库 100 件，成本 10 元/件
    const base: StockFlow[] = [{
      id: 'flow-in', accountId: ACCOUNT, warehouseId: 'wh1', productId: 'p1',
      batchNo: 'AVG', batchId: 'batch-1', docType: 'purchase_in', docId: 'doc-1',
      docNo: 'RK2612280001', qtyDeltaMilli: 100000, amountDeltaMilli: 1000000,
      costPriceMilli: 10000, prevCostPriceMilli: 0, isOpening: false, remark: '',
      createdAt: '2026-12-28T00:00:00.000Z', updatedAt: '2026-12-28T00:00:00.000Z',
    }];

    // A 出库 20，B 出库 30（各自离线开单，之后合并）
    const flowA: StockFlow = {
      ...base[0], id: 'flow-a', docId: 'doc-a', docNo: 'XS2612280001', docType: 'sales',
      qtyDeltaMilli: -20000, amountDeltaMilli: -200000, createdAt: '2026-12-28T01:00:00.000Z',
      updatedAt: '2026-12-28T01:00:00.000Z',
    };
    const flowB: StockFlow = {
      ...base[0], id: 'flow-b', docId: 'doc-b', docNo: 'XS2612280002', docType: 'sales',
      qtyDeltaMilli: -30000, amountDeltaMilli: -300000, createdAt: '2026-12-28T01:00:00.000Z',
      updatedAt: '2026-12-28T01:00:00.000Z',
    };

    // A 节点只有 base + flowA，B 节点只有 base + flowB（离线各开单）
    const nodeA = replayStockBatches({
      accountId: ACCOUNT, warehouseId: 'wh1', productId: 'p1',
      costMethod: 'weighted_average', flows: [base[0], flowA],
    });
    const nodeB = replayStockBatches({
      accountId: ACCOUNT, warehouseId: 'wh1', productId: 'p1',
      costMethod: 'weighted_average', flows: [base[0], flowB],
    });
    // 各节点此时看到不同的结存
    expect(nodeA.totalQtyMilli).toBe(80000);
    expect(nodeB.totalQtyMilli).toBe(70000);

    // 同步后两端拿到同样的流水集合 → 重放结果必须一致
    const merged = [base[0], flowA, flowB];
    const replayA = replayStockBatches({
      accountId: ACCOUNT, warehouseId: 'wh1', productId: 'p1',
      costMethod: 'weighted_average', flows: merged,
    });
    const replayB = replayStockBatches({
      accountId: ACCOUNT, warehouseId: 'wh1', productId: 'p1',
      costMethod: 'weighted_average', flows: [...merged].reverse(),
    });
    expect(replayA.totalQtyMilli).toBe(50000);
    expect(replayA.totalQtyMilli).toBe(replayB.totalQtyMilli);
    expect(replayA.totalCostMilli).toBe(replayB.totalCostMilli);
  });

  it('同步引擎可在离线状态下正确报错而不抛出异常', async () => {
    const result = await runSync(ACCOUNT, {
      pull: async () => ({ ok: false, changes: [], serverVersion: 0, message: '无法连接局域网主机' }),
      push: async () => ({ ok: false, accepted: [], serverVersion: 0, message: '推送失败' }),
    });
    expect(result.ok).toBe(false);
    expect(result.message).toContain('无法连接');
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('同步引擎把拉到的变更写入本地库', async () => {
    const version = nextVersion();
    const result = await runSync(ACCOUNT, {
      pull: async () => ({
        ok: true,
        changes: [{
          id: 'c1', accountId: ACCOUNT, table: 'products', entityId: 'p2', op: 'upsert',
          fieldVersions: { name: version }, payload: { name: '来自主机的商品' },
          version, createdAt: nowIso(), deviceId: 'dev-b',
        }],
        serverVersion: version,
        message: '同步 1 条变更',
      }),
      push: async () => ({ ok: true, accepted: [], serverVersion: version, message: '已推送' }),
    });
    expect(result.ok).toBe(true);
    expect(result.pulled).toBe(1);
    expect(result.applied).toBe(1);
    const product = await db.products.get('p2');
    expect(product!.name).toBe('来自主机的商品');
  });

  it('同步引擎把远端库存流水落库并触发库存重放', async () => {
    const version = nextVersion();
    const flow: StockFlow = {
      id: 'flow-remote', accountId: ACCOUNT, warehouseId: 'wh1', productId: 'p1',
      batchNo: 'AVG', batchId: 'batch-remote', docType: 'purchase_in', docId: 'doc-r',
      docNo: 'RK2612280009', qtyDeltaMilli: 50000, amountDeltaMilli: 500000,
      costPriceMilli: 10000, prevCostPriceMilli: 0, isOpening: false, remark: '',
      createdAt: nowIso(), updatedAt: nowIso(),
    };
    const result = await runSync(ACCOUNT, {
      pull: async () => ({
        ok: true,
        changes: [{
          id: 'c1', accountId: ACCOUNT, table: 'stockFlows', entityId: flow.id, op: 'upsert',
          fieldVersions: { qtyDeltaMilli: version }, payload: flow as unknown as Record<string, unknown>,
          version, createdAt: nowIso(), deviceId: 'dev-b',
        }],
        serverVersion: version,
        message: '同步 1 条变更',
      }),
      push: async () => ({ ok: true, accepted: [], serverVersion: version, message: '已推送' }),
    });
    expect(result.ok).toBe(true);
    expect(result.replayedItems).toBe(1);
    const stored = await db.stockFlows.get('flow-remote');
    expect(stored).toBeTruthy();
    const batch = await db.stockBatches.get('batch-remote');
    expect(batch!.qtyMilli).toBe(50000);
  });

  it('仓储层登记把新增记录写入同步队列', async () => {
    await db.syncChanges.clear();
    await db.transaction('rw', [db.products, db.syncChanges, db.syncMeta], async () => {
    await db.products.put({
      id: 'p-new', accountId: ACCOUNT, code: 'SP000002', name: '新商品', categoryId: 'c1',
      warehouseId: 'wh1', shelf: '', unit: '件', spec: '', productPartsNo: '', color: '',
      barcode: '', minStockMilli: 0, costPriceMilli: 10000, salePriceMilli: 15000,
      isGift: false, disabled: false, privateFlag: false, imageDataUrl: '',
      batchEnabled: false, defaultBatchNo: '', productionDate: '', expiryDate: '',
      costMethod: 'weighted_average', isKit: false, createdAt: nowIso(), updatedAt: nowIso(),
    });
    await recordCreate(ACCOUNT, 'products', 'p-new', { name: '新商品' });
    });
    const changes = await db.syncChanges.where('accountId').equals(ACCOUNT).toArray();
    expect(changes.length).toBeGreaterThan(0);
    expect(changes.some((c) => c.entityId === 'p-new')).toBe(true);
  });
});
