/**
 * 新机器接入局域网主机 · 真实 HTTP 端到端验证
 *
 * 这一组用例走的是**完整真实链路**：
 *   真实 SyncStore 主机 → 真实 HTTP 服务（startSyncServer）→ 真实 HttpSyncTransport → 真实同步引擎
 * 唯一被替换的是「本机数据库」（用 fake-indexeddb 模拟一台全新的机器）。
 *
 * 覆盖场景：
 * 1. 新机器（本地无任何数据）首次同步，能把主机上的全部业务数据一次拉全
 * 2. 首次同步必须请求全量快照（主机变更日志可能被裁剪，增量拿不全）
 * 3. 同步后本机版本号必须推进到远端之上，否则本机后续改动会被旧版本覆盖
 * 4. 二次同步走增量，不重复拉全量
 * 5. 本机改动能推回主机，主机快照随之更新
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { db, nowIso } from '../db/database';
import { HttpSyncTransport } from '../sync/httpTransport';
import { getSyncState, resetSyncProgress, runSync } from '../sync/engine';
import { nextVersion, recordCreate } from '../sync/capture';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { startSyncServer, SyncStore } = require('../../server/syncServer.cjs');

const ACCOUNT = 'acc_default';

let server: { server: unknown; port: number; store: InstanceType<typeof SyncStore> };
let baseUrl = '';

/** 在主机上预置一份业务数据（模拟另一台机器先录入） */
async function seedHostData() {
  const v = Date.now();
  server.store.receive([
    {
      id: 'host-c1', accountId: ACCOUNT, table: 'accountSets', entityId: ACCOUNT,
      op: 'upsert', fieldVersions: { name: v }, payload: { id: ACCOUNT, accountId: ACCOUNT, name: '系统默认账套' },
      version: v, createdAt: nowIso(), deviceId: 'dev-host',
    },
    {
      id: 'host-c2', accountId: ACCOUNT, table: 'products', entityId: 'seed_prod_20000001',
      op: 'upsert', fieldVersions: { name: v, code: v },
      payload: { id: 'seed_prod_20000001', accountId: ACCOUNT, code: '20000001', name: '库存1', unit: '套' },
      version: v, createdAt: nowIso(), deviceId: 'dev-host',
    },
    {
      id: 'host-c3', accountId: ACCOUNT, table: 'products', entityId: 'seed_prod_20000002',
      op: 'upsert', fieldVersions: { name: v, code: v },
      payload: { id: 'seed_prod_20000002', accountId: ACCOUNT, code: '20000002', name: '鸟线270g/60', unit: '粒' },
      version: v, createdAt: nowIso(), deviceId: 'dev-host',
    },
    {
      id: 'host-c4', accountId: ACCOUNT, table: 'warehouses', entityId: 'seed_wh_WH01',
      op: 'upsert', fieldVersions: { name: v },
      payload: { id: 'seed_wh_WH01', accountId: ACCOUNT, code: 'WH01', name: '主仓库' },
      version: v, createdAt: nowIso(), deviceId: 'dev-host',
    },
  ]);
}

describe('新机器接入局域网主机（真实 HTTP 链路）', () => {
  beforeAll(async () => {
    server = await startSyncServer({ port: 0, dataDir: ':memory:', name: '测试主机' });
    baseUrl = `http://127.0.0.1:${server.port}`;
    await seedHostData();
  });

  afterAll(() => {
    const s = server?.server as { close?: () => void } | undefined;
    s?.close?.();
  });

  beforeEach(async () => {
    await db.delete();
    await db.open();
  });

  it('能探测到主机信息与已挂载账套', async () => {
    const transport = new HttpSyncTransport(baseUrl);
    const info = await transport.info();
    expect(info.online).toBe(true);
    expect(info.accounts).toContain(ACCOUNT);
  });

  it('新机器首次同步一次就把主机业务数据全部拉全', async () => {
    const transport = new HttpSyncTransport(baseUrl);
    const result = await runSync(ACCOUNT, transport);

    expect(result.ok).toBe(true);
    expect(result.pulled).toBeGreaterThan(0);
    expect(result.applied).toBeGreaterThan(0);

    const account = await db.accountSets.get(ACCOUNT);
    expect(account?.name).toBe('系统默认账套');

    const products = await db.products.where('accountId').equals(ACCOUNT).toArray();
    expect(products.map((p) => p.name).sort()).toEqual(['库存1', '鸟线270g/60']);

    const warehouses = await db.warehouses.where('accountId').equals(ACCOUNT).toArray();
    expect(warehouses.map((w) => w.name)).toEqual(['主仓库']);
  });

  it('同步后本机版本号推进到远端之上，本机后续改动不会被旧版本覆盖', async () => {
    const transport = new HttpSyncTransport(baseUrl);
    await runSync(ACCOUNT, transport);
    const v = nextVersion();
    expect(v).toBeGreaterThan(Date.now() - 5000);
    // 版本号必须是「墙上时钟级」而不是本地计数器（否则跨机不可比）
    expect(v).toBeGreaterThan(1_700_000_000_000);
  });

  it('二次同步走增量，不重复拉全量', async () => {
    const transport = new HttpSyncTransport(baseUrl);
    await runSync(ACCOUNT, transport);
    const second = await runSync(ACCOUNT, transport);
    expect(second.ok).toBe(true);
    expect(second.pulled).toBe(0);
  });

  it('本机改动能推回主机，主机快照随之更新', async () => {
    const transport = new HttpSyncTransport(baseUrl);
    await runSync(ACCOUNT, transport);

    // 本机新增一条商品（写入数据 + 登记变更，与真实客户端语义一致）
    await db.products.put({
      id: 'local-p1', accountId: ACCOUNT, code: '30000001', name: '本机新增商品',
      unit: '箱', categoryId: '', warehouseId: '',
      createdAt: nowIso(), updatedAt: nowIso(),
    } as never);
    await recordCreate(ACCOUNT, 'products', 'local-p1', {
      id: 'local-p1', accountId: ACCOUNT, code: '30000001', name: '本机新增商品', unit: '箱',
    });

    const result = await runSync(ACCOUNT, transport);
    expect(result.pushed).toBeGreaterThan(0);

    const snap = server.store.snapshot(ACCOUNT);
    const names = (snap.tables.products ?? []).map((r: { data: { name: string } }) => r.data.name);
    expect(names).toContain('本机新增商品');
  });

  it('重置同步进度后，下次同步重新走全量对齐', async () => {
    const transport = new HttpSyncTransport(baseUrl);
    await runSync(ACCOUNT, transport);

    // 已经同步过一次，此时走增量
    const incremental = await runSync(ACCOUNT, transport);
    expect(incremental.pulled).toBe(0);

    // 重置进度 → 下次同步重新请求全量快照
    await resetSyncProgress(ACCOUNT);
    const state = await getSyncState(ACCOUNT);
    expect(state.pulledVersion).toBe(0);

    let requestedFull = false;
    const spyTransport = new HttpSyncTransport(baseUrl);
    const originalPull = spyTransport.pull.bind(spyTransport);
    spyTransport.pull = async (payload) => {
      requestedFull = payload.full === true;
      return originalPull(payload);
    };

    const full = await runSync(ACCOUNT, spyTransport);
    expect(requestedFull).toBe(true);
    expect(full.ok).toBe(true);
    expect(full.pulled).toBeGreaterThan(0);
  });
});
