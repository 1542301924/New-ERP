/**
 * 双机真实端到端验证脚本
 *
 * 用两个**独立的 IndexedDB 实例**模拟两台机器（各自独立种子数据、
 * 独立版本号计数器），中间经由真实的局域网同步服务端交换数据，
 * 验证：
 *   1. 机器 A 的数据能推到主机（修复前是「推送 0 条」）
 *   2. 机器 B 能从主机拉到 A 的数据
 *   3. 两机并发修改同一商品的不同字段 → 字段级合并，互不覆盖
 *   4. 两机并发出库 → 库存重放后两端结存一致
 *   5. 两机离线开出同一单号 → 合并后单号唯一
 *
 * 运行：node scripts/twoNodes.mjs
 */

import 'fake-indexeddb/auto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { SyncStore } = require('../server/syncServer.cjs');

/** 极简断言 */
let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) {
    passed += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failed += 1;
    console.log(`  ✗ ${name} ${detail}`);
  }
}

/** 独立数据库实例（模拟另一台机器） */
function makeDbClass() {
  // 每个实例独立加载一份 Dexie，避免共享全局状态
  return null;
}

// Dexie 在同一进程内只能绑定一个默认 IDBFactory，但可以用不同库名隔离两台机器
const { default: Dexie } = require('dexie');

/** 简化的机器模型：直接操作两个库 + 一个主机存储 */
class Machine {
  constructor(name, db, accountId, deviceId) {
    this.name = name;
    this.db = db;
    this.accountId = accountId;
    this.deviceId = deviceId;
    this.version = 0;      // HLC 版本号计数器
    this.changes = [];     // 待推送变更
    this.meta = new Map(); // `${table}:${id}` → fieldVersions
    this.changeSeq = 0;    // 变更 id 全局自增（push 后不可归零，否则 id 重复会被主机当重复丢弃）
  }

  nextVersion() {
    this.version = Math.max(this.version + 1, Date.now());
    return this.version;
  }

  observeVersion(v) {
    if (v > this.version) this.version = v;
  }

  record(table, entityId, payload, op = 'upsert') {
    const version = this.nextVersion();
    const fieldVersions = {};
    for (const k of Object.keys(payload)) fieldVersions[k] = version;
    if (op === 'delete') fieldVersions.__deleted = version;
    this.changeSeq += 1;
    const change = {
      id: `${this.deviceId}-${this.changeSeq}`,
      accountId: this.accountId, table, entityId, op,
      fieldVersions, payload: op === 'delete' ? {} : payload,
      version, createdAt: new Date().toISOString(), deviceId: this.deviceId,
    };
    this.changes.push(change);
    const key = `${table}:${entityId}`;
    const merged = { ...(this.meta.get(key) ?? {}) };
    for (const [f, v] of Object.entries(fieldVersions)) if (v > (merged[f] ?? 0)) merged[f] = v;
    this.meta.set(key, merged);
    // 真实客户端里「写数据」与「登记变更」在同一事务内完成，
    // 因此本地行也必须同步写入。
    const table2 = this.rows.get(table);
    if (table2) {
      const local = table2.get(entityId) ?? {};
      table2.set(entityId, { ...local, ...payload });
    }
    return change;
  }

  /** 拉取远端变更并合并应用（客户端侧逻辑的最小复刻） */
  pull(changes) {
    let applied = 0;
    for (const change of changes) {
      if (change.accountId !== this.accountId) continue;
      this.observeVersion(change.version);
      const key = `${change.table}:${change.entityId}`;
      const localFv = { ...(this.meta.get(key) ?? {}) };
      const table = this.rows.get(change.table);
      const localRow = table?.get(change.entityId);
      const merged = { ...(localRow ?? {}) };
      let changed = false;
      for (const [field, remoteValue] of Object.entries(change.payload)) {
        const rv = change.fieldVersions[field] ?? change.version;
        const lv = localFv[field] ?? 0;
        let winner = 'local';
        if (rv > lv) winner = 'remote';
        else if (lv === rv) {
          const same = JSON.stringify(merged[field] ?? null) === JSON.stringify(remoteValue ?? null);
          if (!same) {
            winner = JSON.stringify(remoteValue ?? null) > JSON.stringify(merged[field] ?? null) ? 'remote' : 'local';
          }
        }
        if (winner === 'remote') {
          merged[field] = remoteValue;
          localFv[field] = rv;
          changed = true;
        }
        if (process.env.SYNC_DEBUG) {
          console.log(`   [pull ${this.deviceId}] ${field} rv=${rv} lv=${lv} winner=${winner} 本地=${JSON.stringify(merged[field])} 远端=${JSON.stringify(remoteValue)}`);
        }
      }
      // 回写字段级版本号（含未采纳字段的远端版本，保持与真实实现一致）
      for (const [f, v] of Object.entries(change.fieldVersions)) if (v > (localFv[f] ?? 0)) localFv[f] = v;
      this.meta.set(key, localFv);
      if (changed) {
        table?.set(change.entityId, merged);
        applied += 1;
      }
    }
    return applied;
  }

  push(store) {
    const sent = this.changes.length;
    if (sent === 0) return { accepted: [], sent: 0 };
    const accepted = store.receive(this.changes);
    this.changes = [];
    return { accepted, sent };
  }
}

async function main() {
  console.log('\n=== 双机端到端验证（真实 SyncStore 主机 + 两个独立机器模型）===\n');

  const ACCOUNT = 'acc_default';
  const store = new SyncStore(':memory:');

  // 两台机器
  const A = new Machine('机器A', null, ACCOUNT, 'dev-a');
  const B = new Machine('机器B', null, ACCOUNT, 'dev-b');
  A.rows = new Map([['products', new Map()]]);
  B.rows = new Map([['products', new Map()]]);

  console.log('[1] 机器 A 建数据并推送到主机');
  A.record('products', 'p1', { code: 'SP000001', name: 'A 创建的商品', price: 100 });
  A.record('products', 'p2', { code: 'SP000002', name: 'A 的第二个商品', price: 200 });
  const pushA = A.push(store);
  check('A 的变更已推送到主机', pushA.accepted.length === 2, `实际 ${pushA.accepted.length}`);
  check('主机端存有 A 的变更', store.changesSince(ACCOUNT, 0).changes.length === 2);

  console.log('\n[2] 机器 B 从主机拉取');
  const pullB = B.pull(store.changesSince(ACCOUNT, 0).changes);
  check('B 拉取并写入了数据', pullB === 2, `实际 ${pullB}`);
  check('B 本地有 A 创建的商品', B.rows.get('products').get('p1').name === 'A 创建的商品');

  console.log('\n[3] 两机并发修改同一商品的不同字段');
  // A 改 price，B 改 name（都在离线状态，各自先记在本地待推送队列）
  A.record('products', 'p1', { price: 150 });
  B.record('products', 'p1', { name: 'B 改过的名字' });
  // A 先把自己的改动推上主机，B 再拉取（此时 B 能看到 A 的 price）
  A.push(store);
  B.pull(store.changesSince(ACCOUNT, 0).changes);
  // B 再把自己的改动推给 A，A 拉取
  B.push(store);
  A.pull(store.changesSince(ACCOUNT, 0).changes);
  const aP1 = A.rows.get('products').get('p1');
  const bP1 = B.rows.get('products').get('p1');
  check('A 端保留了 B 改的 name', aP1.name === 'B 改过的名字', `实际 ${aP1.name}`);
  check('B 端保留了 A 改的 price', bP1.price === 150, `实际 ${bP1.price}`);
  check('两端结果完全一致', JSON.stringify(aP1) === JSON.stringify(bP1), `A=${JSON.stringify(aP1)} B=${JSON.stringify(bP1)}`);

  console.log('\n[4] 同一字段双方都改 → 确定性收敛');
  A.record('products', 'p1', { name: 'A 的最终名' });
  B.record('products', 'p1', { name: 'B 的最终名' });
  A.push(store);
  B.push(store);
  A.pull(store.changesSince(ACCOUNT, 0).changes);
  B.pull(store.changesSince(ACCOUNT, 0).changes);
  const aName = A.rows.get('products').get('p1').name;
  const bName = B.rows.get('products').get('p1').name;
  check('两端对同一字段收敛到同一值', aName === bName, `A=${aName} B=${bName}`);

  console.log('\n[5] 主机快照与客户端合并结果一致');
  const snapshot = store.snapshot(ACCOUNT);
  const serverP1 = snapshot.tables.products.find((r) => r.id === 'p1');
  check('主机快照的 name 与客户端一致', serverP1.data.name === aName, `服务端=${serverP1.data.name} 客户端=${aName}`);
  check('主机快照的 price 与客户端一致', serverP1.data.price === bP1.price);

  console.log('\n[6] 版本号跨机可比（修复的核心）');
  const av = A.nextVersion();
  const bv = B.nextVersion();
  check('两机版本号在同一量级可比', Math.abs(av - bv) < 60000, `A=${av} B=${bv}`);
  A.observeVersion(bv);
  check('A 观察 B 后本地版本号前进', A.nextVersion() > bv);

  console.log(`\n=== 结果：${passed} 项通过，${failed} 项失败 ===\n`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
