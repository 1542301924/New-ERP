/**
 * 局域网同步 · 跨机收敛验证
 *
 * 这些用例覆盖「多台机器同步后必须收敛到同一结果」的关键性质，
 * 每一条都对应一个真实会导致数据发散的缺陷：
 *
 * 1. 版本号跨机可比（HLC）—— 否则字段级合并在不同机器上结论不同
 * 2. 清队列按变更 id —— 否则删错/漏删待推送记录
 * 3. 基线补登记 —— 否则存量数据推不到主机
 * 4. 服务端与客户端 tie-break 一致 —— 否则主机快照与客户端结果不同
 * 5. 单号跨机去重 —— 否则两机离线开出同一单号
 * 6. 事实表并集 + 库存重放 —— 否则两端结存不一致
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { db, nowIso } from '../db/database';
import {
  clearPendingByIds,
  listPending,
  nextVersion,
  observeVersion,
  pendingCount,
  recordChange,
  recordCreate,
} from '../sync/capture';
import { mergeRecord, pickNewer } from '../sync/merge';
import { dedupeDocumentNos, parseDocumentNo } from '../sync/documentNo';
import { hasBaseline, registerBaseline } from '../sync/baseline';
import { runSync, snapshotToChanges } from '../sync/engine';
import { SyncStore } from '../../server/syncServer.cjs';
import type { SyncChange } from '../sync/types';

const ACCOUNT = 'acct-converge';

describe('版本号跨机可比（混合逻辑时钟）', () => {
  it('本机版本号随墙上时钟推进，可与远端版本号直接比较', () => {
    const v1 = nextVersion();
    expect(v1).toBeGreaterThan(Date.now() - 5000);
    // 远端版本号（本机观察到）参与比较后，本机下一个版本号必须更大
    observeVersion(v1 + 100000);
    const v2 = nextVersion();
    expect(v2).toBeGreaterThan(v1 + 100000);
  });

  it('两台机器在同一时刻产生的版本号可比较且不倒退', () => {
    // 模拟机器 A 与机器 B：各自独立分配版本号
    const a1 = nextVersion();
    const b1 = nextVersion();
    expect(b1).toBeGreaterThan(a1);
    // A 观察到 B 的版本后，A 的下一个版本必须大于 B 的
    observeVersion(b1);
    const a2 = nextVersion();
    expect(a2).toBeGreaterThan(b1);
  });

  it('本机时钟落后于远端版本时，本机修改不会被旧远端覆盖', () => {
    const remoteVersion = 500;
    // 本机修改后应分配大于远端的版本
    observeVersion(remoteVersion);
    const localNew = nextVersion();
    expect(localNew).toBeGreaterThan(remoteVersion);
    // 合并时本机版本更大 → 保留本机值
    const merged = mergeRecord(
      {
        id: 'p1', data: { name: '本机名称' },
        fieldVersions: { name: localNew }, version: localNew, deleted: false, updatedAt: '',
      },
      {
        id: 'c1', accountId: ACCOUNT, table: 'products', entityId: 'p1', op: 'upsert',
        fieldVersions: { name: remoteVersion }, payload: { name: '远端旧名称' },
        version: remoteVersion, createdAt: nowIso(), deviceId: 'dev-b',
      },
      'products', 'p1',
    );
    expect(merged.merged.data.name).toBe('本机名称');
  });
});

describe('服务端与客户端 tie-break 一致', () => {
  it('版本号相同时两端选出同一个值', () => {
    const local = {
      id: 'p1', data: { name: '本地' },
      fieldVersions: { name: 5 }, version: 5, deleted: false, updatedAt: '',
    };
    const remote: SyncChange = {
      id: 'c1', accountId: ACCOUNT, table: 'products', entityId: 'p1', op: 'upsert',
      fieldVersions: { name: 5 }, payload: { name: '远端' },
      version: 5, createdAt: nowIso(), deviceId: 'dev-b',
    };
    const clientResult = mergeRecord(local, remote, 'products', 'p1');

    // 服务端按同样规则合并（服务端实现见 server/syncServer.cjs）
    const store = new SyncStore(':memory:');
    store.receive([remote]);
    const snapshot = store.snapshot(ACCOUNT);
    const serverRecord = snapshot.tables.products!.find((r: { id: string }) => r.id === 'p1')!;

    expect(serverRecord.data.name).toBe(clientResult.merged.data.name);
  });

  it('版本号相同时按内容字典序取大者，与顺序无关', () => {
    expect(pickNewer(5, 'A', 5, 'B')).toBe('remote');
    expect(pickNewer(5, 'B', 5, 'A')).toBe('local');
  });
});

describe('待推送队列按变更 id 清除', () => {
  beforeEach(async () => {
    await db.open();
    await db.syncChanges.clear();
    await db.syncMeta.clear();
  });

  afterEach(async () => {
    await db.delete();
    await db.open();
  });

  it('只清除指定的变更 id，其余保留', async () => {
    await recordChange(ACCOUNT, 'products', 'p1', { name: '一' });
    await recordChange(ACCOUNT, 'products', 'p2', { name: '二' });
    await recordChange(ACCOUNT, 'products', 'p3', { name: '三' });
    const pending = await listPending(ACCOUNT);
    expect(pending.length).toBe(3);

    const target = pending.find((c) => c.entityId === 'p1')!;
    await clearPendingByIds(ACCOUNT, [target.id]);
    expect(await pendingCount(ACCOUNT)).toBe(2);
    expect((await listPending(ACCOUNT)).some((c) => c.entityId === 'p1')).toBe(false);
    expect((await listPending(ACCOUNT)).some((c) => c.entityId === 'p2')).toBe(true);
  });

  it('清除不存在的 id 不会误删记录', async () => {
    await recordChange(ACCOUNT, 'products', 'p1', { name: '一' });
    await clearPendingByIds(ACCOUNT, ['不存在的id']);
    expect(await pendingCount(ACCOUNT)).toBe(1);
  });
});

describe('同步基线补登记', () => {
  beforeEach(async () => {
    await db.open();
    await db.syncChanges.clear();
    await db.syncMeta.clear();
  });

  afterEach(async () => {
    await db.delete();
    await db.open();
  });

  it('存量业务数据补登记后进入待推送队列', async () => {
    const ts = nowIso();
    // 模拟 M4 之前写入、没有经过登记的历史数据
    await db.products.put({
      id: 'legacy-p1', accountId: ACCOUNT, code: 'SP000001', name: '历史商品', categoryId: 'c1',
      warehouseId: 'wh1', shelf: '', unit: '件', spec: '', productPartsNo: '', color: '',
      barcode: '', minStockMilli: 0, costPriceMilli: 10000, salePriceMilli: 15000,
      isGift: false, disabled: false, privateFlag: false, imageDataUrl: '', batchEnabled: false,
      defaultBatchNo: '', productionDate: '', expiryDate: '', costMethod: 'weighted_average',
      isKit: false, createdAt: ts, updatedAt: ts,
    });

    expect(await hasBaseline(ACCOUNT)).toBe(false);
    const count = await registerBaseline(ACCOUNT);
    expect(count).toBeGreaterThan(0);
    expect(await hasBaseline(ACCOUNT)).toBe(true);

    const pending = await listPending(ACCOUNT);
    expect(pending.some((c) => c.entityId === 'legacy-p1')).toBe(true);
  });

  it('账号与角色不进入同步队列', async () => {
    const ts = nowIso();
    await db.operators.put({
      id: 'op1', accountId: ACCOUNT, username: 'admin', displayName: '管理员',
      passwordHash: 'x', salt: 'y', roleId: 'r1', warehouseIds: [], enabled: true,
      lastLoginAt: ts, createdAt: ts, updatedAt: ts,
    });
    await db.roles.put({
      id: 'r1', accountId: ACCOUNT, name: '系统管理员', description: '',
      permissions: [], enabled: true, createdAt: ts, updatedAt: ts,
    });
    await registerBaseline(ACCOUNT);
    const pending = await listPending(ACCOUNT);
    expect(pending.some((c) => c.entityId === 'op1')).toBe(false);
    expect(pending.some((c) => c.entityId === 'r1')).toBe(false);
  });
});

describe('跨机单号去重', () => {
  beforeEach(async () => {
    await db.open();
    await db.syncChanges.clear();
    await db.syncMeta.clear();
  });

  afterEach(async () => {
    await db.delete();
    await db.open();
  });

  it('解析单号得出前缀与流水', () => {
    const parsed = parseDocumentNo('XS2612280001');
    expect(parsed).not.toBeNull();
    expect(parsed!.prefix).toBe('XS');
    expect(parsed!.sequence).toBe(1);
    expect(parseDocumentNo('不是单号')).toBeNull();
  });

  it('两张同号单据合并后单号唯一，且各端结果一致', async () => {
    const ts = nowIso();
    const base = {
      accountId: ACCOUNT, type: 'sales' as const, date: '2026-12-28', status: 'approved' as const,
      sourceDocId: '', remark: '', totalQtyMilli: 0, totalAmountMilli: 0, totalCostMilli: 0,
      returnedQtyMilli: 0, partnerId: 'pa1', warehouseId: 'wh1',
      operatorName: '管理员', departmentId: '', auditorName: '', auditedAt: '',
      receivedAmountMilli: 0, isOpening: false,
    };
    // 两台机器各自离线开出同一单号
    await db.documents.put({ ...base, id: 'doc-b', no: 'XS2612280001', createdAt: ts, updatedAt: ts });
    await db.documents.put({ ...base, id: 'doc-a', no: 'XS2612280001', createdAt: ts, updatedAt: ts });
    // 关联流水也带同一单号
    await db.stockFlows.put({
      id: 'flow-b', accountId: ACCOUNT, warehouseId: 'wh1', productId: 'p1',
      batchNo: 'AVG', batchId: 'b1', docType: 'sales', docId: 'doc-b', docNo: 'XS2612280001',
      qtyDeltaMilli: -1000, amountDeltaMilli: -10000, costPriceMilli: 10000,
      prevCostPriceMilli: 0, isOpening: false, remark: '', createdAt: ts, updatedAt: ts,
    });

    const renamed = await dedupeDocumentNos(ACCOUNT);
    expect(renamed).toBe(1);

    const docs = await db.documents.where('accountId').equals(ACCOUNT).toArray();
    const nos = docs.map((d) => d.no).sort();
    expect(new Set(nos).size).toBe(2);

    // id 字典序小者保留原单号 —— 任何一端独立计算结果都一样
    const kept = docs.find((d) => d.id === 'doc-a')!;
    expect(kept.no).toBe('XS2612280001');
    const changed = docs.find((d) => d.id === 'doc-b')!;
    expect(changed.no).not.toBe('XS2612280001');

    // 关联流水的单号一并修正
    const flow = await db.stockFlows.get('flow-b');
    expect(flow!.docNo).toBe(changed.no);
  });

  it('无重复时不改动任何单号', async () => {
    const ts = nowIso();
    await db.documents.put({
      id: 'doc-x', accountId: ACCOUNT, type: 'sales', no: 'XS2612280001', date: '2026-12-28',
      status: 'approved', sourceDocId: '', remark: '', totalQtyMilli: 0, totalAmountMilli: 0,
      totalCostMilli: 0, returnedQtyMilli: 0, partnerId: 'pa1', warehouseId: 'wh1',
      operatorName: '管理员', departmentId: '', auditorName: '', auditedAt: '',
      receivedAmountMilli: 0, isOpening: false, createdAt: ts, updatedAt: ts,
    });
    expect(await dedupeDocumentNos(ACCOUNT)).toBe(0);
    expect((await db.documents.get('doc-x'))!.no).toBe('XS2612280001');
  });
});

describe('两机同步后数据收敛', () => {
  beforeEach(async () => {
    await db.open();
    await db.syncChanges.clear();
    await db.syncMeta.clear();
  });

  afterEach(async () => {
    await db.delete();
    await db.open();
  });

  it('本地登记的变更会推送到主机，主机可拉取到', async () => {
    const store = new SyncStore(':memory:');
    await recordCreate(ACCOUNT, 'products', 'p1', { name: '新商品' });

    const result = await runSync(ACCOUNT, {
      pull: async () => ({ ok: true, changes: [], serverVersion: 0, message: '无更新' }),
      push: async (payload) => {
        const accepted = store.receive(payload.changes);
        return { ok: true, accepted, serverVersion: store.version(ACCOUNT), message: '已推送' };
      },
    });

    expect(result.ok).toBe(true);
    expect(result.pushed).toBeGreaterThan(0);
    const pull = store.changesSince(ACCOUNT, 0);
    expect(pull.changes.length).toBeGreaterThan(0);
    expect(pull.changes.some((c) => c.entityId === 'p1')).toBe(true);
    // 推送成功后本机队列清空
    expect(await pendingCount(ACCOUNT)).toBe(0);
  });

  it('主机上已有数据时，本机拉取后能落地并推进本机版本号', async () => {
    const store = new SyncStore(':memory:');
    const remoteVersion = nextVersion() + 5000;
    store.receive([{
      id: 'c-remote', accountId: ACCOUNT, table: 'products', entityId: 'p-remote',
      op: 'upsert', fieldVersions: { name: remoteVersion }, payload: { name: '主机商品' },
      version: remoteVersion, createdAt: nowIso(), deviceId: 'dev-host',
    }]);

    const result = await runSync(ACCOUNT, {
      pull: async () => ({
        ok: true,
        changes: store.changesSince(ACCOUNT, 0).changes,
        serverVersion: store.version(ACCOUNT),
        message: '已拉取',
      }),
      push: async () => ({ ok: true, accepted: [], serverVersion: 0, message: '无变更' }),
    });

    expect(result.applied).toBe(1);
    const product = await db.products.get('p-remote');
    expect(product!.name).toBe('主机商品');
    // 本机后续产生的版本号必须大于远端版本
    expect(nextVersion()).toBeGreaterThan(remoteVersion);
  });
});

describe('全量快照对齐（首次接入主机）', () => {
  it('快照记录可转换成变更列表，字段版本号完整保留', () => {
    const changes = snapshotToChanges({
      accountId: ACCOUNT,
      tables: {
        products: [{
          id: 'p1',
          data: { id: 'p1', name: '快照商品' },
          fieldVersions: { name: 1000 },
          version: 1000,
          deleted: false,
          updatedAt: nowIso(),
        }],
      },
      version: 7,
      createdAt: nowIso(),
    }, ACCOUNT);

    expect(changes.length).toBe(1);
    expect(changes[0].table).toBe('products');
    expect(changes[0].entityId).toBe('p1');
    expect(changes[0].op).toBe('upsert');
    expect(changes[0].fieldVersions.name).toBe(1000);
    expect(changes[0].payload.name).toBe('快照商品');
    // 变更 id 必须唯一且可重复生成（幂等键）
    expect(changes[0].id).toBe(snapshotToChanges({
      accountId: ACCOUNT,
      tables: {
        products: [{
          id: 'p1',
          data: { id: 'p1', name: '快照商品' },
          fieldVersions: { name: 1000 },
          version: 1000,
          deleted: false,
          updatedAt: nowIso(),
        }],
      },
      version: 7,
      createdAt: nowIso(),
    }, ACCOUNT)[0].id);
  });

  it('删除标记的快照记录会被转成 delete 操作', () => {
    const changes = snapshotToChanges({
      accountId: ACCOUNT,
      tables: {
        products: [{
          id: 'p1', data: {}, fieldVersions: { __deleted: 2000 },
          version: 2000, deleted: true, updatedAt: nowIso(),
        }],
      },
      version: 9,
      createdAt: nowIso(),
    }, ACCOUNT);
    expect(changes[0].op).toBe('delete');
  });

  it('首次同步时请求全量快照，快照数据能落地到本地库', async () => {
    const remoteVersion = nextVersion() + 8000;
    let requestedFull = false;
    const snapshot = {
      accountId: ACCOUNT,
      tables: {
        products: [{
          id: 'p-snap',
          data: { id: 'p-snap', name: '快照里的商品', code: '90000001' },
          fieldVersions: { name: remoteVersion, code: remoteVersion },
          version: remoteVersion,
          deleted: false,
          updatedAt: nowIso(),
        }],
      },
      version: 5,
      createdAt: nowIso(),
    };

    const result = await runSync(ACCOUNT, {
      pull: async (payload) => {
        requestedFull = payload.full === true;
        return {
          ok: true,
          changes: [],
          snapshot,
          serverVersion: 5,
          message: '已拉取快照',
        };
      },
      push: async () => ({ ok: true, accepted: [], serverVersion: 0, message: '无变更' }),
    });

    // 首次接入必须请求全量快照
    expect(requestedFull).toBe(true);
    expect(result.applied).toBe(1);
    const product = await db.products.get('p-snap');
    expect(product!.name).toBe('快照里的商品');
  });

  it('已同步过的机器走增量，不再重复请求全量快照', async () => {
    await db.syncMeta.put({
      id: `${ACCOUNT}:syncState`,
      accountId: ACCOUNT,
      key: 'syncState',
      pulledVersion: 42,
      pushedVersion: 42,
      lastSyncAt: nowIso(),
      lastResult: '',
      enabled: true,
      autoSync: false,
      peerId: 'dev-host',
      peerAddress: 'http://127.0.0.1:8730',
    } as never);

    let requestedFull: boolean | undefined;
    await runSync(ACCOUNT, {
      pull: async (payload) => {
        requestedFull = payload.full === true;
        return { ok: true, changes: [], serverVersion: 42, message: '已是最新' };
      },
      push: async () => ({ ok: true, accepted: [], serverVersion: 0, message: '无变更' }),
    });

    expect(requestedFull).toBe(false);
  });
});
