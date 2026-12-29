/**
 * 局域网同步 · 本地变更捕获
 *
 * 冻结规格：Q6.2-B「按单据/字段级版本号自动合并」。
 *
 * 实现方式：**仓储层显式登记**，而不是数据库写钩子。
 *
 * 为什么不���钩子：Dexie 的表级 hook 运行在业务写事务内，而跨表写入要求
 * `syncChanges` / `syncMeta` 已在该事务的 scope 中；否则会抛
 * 「Table syncChanges not included in parent transaction」，导致登记静默失败、
 * 数据写了却没进同步队列（漏同步）。因此统一约定：
 *
 *   1. 仓储层的事务 scope 一律带上 db.syncChanges 与 db.syncMeta
 *   2. 写完数据后调用本模块的 recordXxx 登记字段级版本号
 *
 * 这样「数据写入」与「同步登记」在同一事务内原子生效，登记失败则整体回滚。
 */

import { db, newId, nowIso } from '../db/database';
import {
  DELETED_FIELD,
  FACT_TABLES,
  type SyncChange,
  type SyncTable,
} from './types';

/** 变更登记：字段 → 版本号 */
export interface FieldVersions {
  [field: string]: number;
}

/** 本机设备标识（首次访问生成并持久化） */
const DEVICE_KEY = 'erp.sync.deviceId';
const DEVICE_NAME_KEY = 'erp.sync.deviceName';

/**
 * 版本号必须**跨机可比**，否则字段级合并会在不同机器上得出不同结论（不收敛）。
 *
 * 纯本地自增计数器（1,2,3…）做不到：A 机的第 5 号和 B 机的第 3 号毫无关系，
 * A 把 name 改成 X、B 把 price 改成 Y，合并时无法判断谁的版本"更新"。
 *
 * 这里采用 **混合逻辑时钟（HLC）**：
 *   版本号 = max(本机已见最大版本 + 1, 墙上时钟毫秒数)
 *
 * 性质：
 * - 跨机可比（同一毫秒时间轴，偏差在秒级以内，局域网内 NTP 已足够）
 * - 本机严格单调递增（墙上时钟回拨也不会倒退）
 * - 收到远端变更时推进本机时钟（observeVersion），保证本机后续修改一定
 *   "新于"已见到的远端版本，避免本地改动被旧远端覆盖
 */
let globalVersion = 0;

/** 分配下一个版本号（严格单调递增，且不早于已观察到的远端版本） */
export function nextVersion(): number {
  const wall = Date.now();
  globalVersion = Math.max(globalVersion + 1, wall);
  return globalVersion;
}

/** 观察某个表的版本号，确保不会低于已有值 */
export function observeVersion(version: number): void {
  if (version > globalVersion) globalVersion = version;
}

/** 当前全局版本号 */
export function currentVersion(): number {
  return globalVersion;
}

export function getDeviceId(): string {
  if (typeof localStorage === 'undefined') return 'node-device';
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = newId();
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

export function getDeviceName(): string {
  if (typeof localStorage === 'undefined') return '本机';
  let name = localStorage.getItem(DEVICE_NAME_KEY);
  if (!name) {
    name = `本机-${getDeviceId().slice(0, 6)}`;
    localStorage.setItem(DEVICE_NAME_KEY, name);
  }
  return name;
}

export function setDeviceName(name: string): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(DEVICE_NAME_KEY, name.trim() || '本机');
}

/** 本地专有字段，不参与同步 */
const LOCAL_FIELDS = new Set(['syncVersion', 'syncFieldVersions']);

export function pickSyncFields(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (LOCAL_FIELDS.has(key)) continue;
    if (value === undefined) continue;
    out[key] = value;
  }
  return out;
}

/** 计算两个对象之间的字段级差异 */
export function diffFields(
  before: Record<string, unknown> | null,
  after: Record<string, unknown>,
): { fields: Record<string, unknown>; changed: string[] } {
  if (!before) {
    return { fields: { ...after }, changed: Object.keys(after) };
  }
  const fields: Record<string, unknown> = {};
  const changed: string[] = [];
  for (const [key, value] of Object.entries(after)) {
    const old = before[key];
    const same = old === value
      || (old === null && value === undefined)
      || (old === undefined && value === null)
      || (typeof old === 'object' && typeof value === 'object'
        && JSON.stringify(old) === JSON.stringify(value));
    if (!same) {
      fields[key] = value;
      changed.push(key);
    }
  }
  for (const key of Object.keys(before)) {
    if (!(key in after)) {
      fields[key] = null;
      changed.push(key);
    }
  }
  return { fields, changed };
}

/** 本地字段级版本号存储的键 */
export function metaKey(table: string, entityId: string): string {
  return `${table}:${entityId}`;
}

/**
 * 登记一条变更并更新本地字段级版本号。
 *
 * 必须在仓储层的事务内调用（该事务 scope 需包含 syncChanges 与 syncMeta）。
 *
 * @param accountId   所属账套
 * @param table       表名
 * @param entityId    记录 id
 * @param payload     变更字段的值（新增时传整行，修改时传变化字段）
 * @param op          upsert / delete
 */
export async function recordChange(
  accountId: string,
  table: SyncTable,
  entityId: string,
  payload: Record<string, unknown>,
  op: 'upsert' | 'delete' = 'upsert',
): Promise<void> {
  if (!entityId) return;
  const version = nextVersion();
  const fieldVersions: FieldVersions = {};
  for (const key of Object.keys(payload)) fieldVersions[key] = version;
  if (op === 'delete') fieldVersions[DELETED_FIELD] = version;

  const change: SyncChange = {
    id: newId(),
    accountId,
    table,
    entityId,
    op,
    fieldVersions,
    payload: op === 'delete' ? {} : payload,
    version,
    createdAt: nowIso(),
    deviceId: getDeviceId(),
  };
  await db.syncChanges.put(change);

  // 更新本地字段级版本号（合并时作为「本地是否更新」的依据）
  const id = metaKey(table, entityId);
  const existing = await db.syncMeta.get(id);
  const merged: Record<string, number> = { ...(existing?.fieldVersions ?? {}) };
  for (const [field, v] of Object.entries(fieldVersions)) {
    if (v > (merged[field] ?? 0)) merged[field] = v;
  }
  await db.syncMeta.put({
    id,
    table,
    entityId,
    accountId,
    fieldVersions: merged,
    version: Math.max(existing?.version ?? 0, version),
    deleted: op === 'delete',
    updatedAt: nowIso(),
  });
}

/**
 * 登记新增记录（整行）。
 */
export async function recordCreate(
  accountId: string,
  table: SyncTable,
  entityId: string,
  row: Record<string, unknown>,
): Promise<void> {
  await recordChange(accountId, table, entityId, pickSyncFields(row), 'upsert');
}

/**
 * 登记修改记录（仅变化字段）。
 */
export async function recordUpdate(
  accountId: string,
  table: SyncTable,
  entityId: string,
  changedFields: Record<string, unknown>,
): Promise<void> {
  if (Object.keys(changedFields).length === 0) return;
  await recordChange(accountId, table, entityId, changedFields, 'upsert');
}

/**
 * 登记删除记录（墓碑）。
 */
export async function recordDelete(
  accountId: string,
  table: SyncTable,
  entityId: string,
): Promise<void> {
  await recordChange(accountId, table, entityId, {}, 'delete');
}

/**
 * 读取本地记录的字段级版本号。
 */
export async function getFieldVersions(
  table: string,
  entityId: string,
): Promise<{ fieldVersions: Record<string, number>; version: number; deleted: boolean } | null> {
  const row = await db.syncMeta.get(metaKey(table, entityId));
  if (!row) return null;
  return { fieldVersions: row.fieldVersions, version: row.version, deleted: row.deleted };
}

/**
 * 回写合并后的字段级版本号（远端同步进来时调用）。
 */
export async function bumpFieldVersions(
  accountId: string,
  table: SyncTable,
  entityId: string,
  fieldVersions: Record<string, number>,
  version: number,
  deleted = false,
): Promise<void> {
  if (!entityId) return;
  const id = metaKey(table, entityId);
  const existing = await db.syncMeta.get(id);
  const merged: Record<string, number> = { ...(existing?.fieldVersions ?? {}) };
  for (const [field, v] of Object.entries(fieldVersions)) {
    if (v > (merged[field] ?? 0)) merged[field] = v;
  }
  await db.syncMeta.put({
    id,
    table,
    entityId,
    accountId,
    fieldVersions: merged,
    version: Math.max(existing?.version ?? 0, version),
    deleted,
    updatedAt: nowIso(),
  });
}

/** 是否为事实表（只登记新增，修改不登记） */
export function isFactTable(table: SyncTable): boolean {
  return FACT_TABLES.includes(table);
}

/**
 * 清除指定 id 的已推送变更。
 *
 * 必须按**变更 id**清除，不能按版本号比较：
 * 服务端的 serverVersion 与客户端的 version 是两个不同的计数域
 * （前者是主机全局序号，后者是 HLC 时间戳），混用会删错记录。
 */
export async function clearPendingByIds(accountId: string, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const rows = await db.syncChanges
    .where('accountId')
    .equals(accountId)
    .filter((c) => ids.includes(c.id))
    .toArray();
  if (rows.length === 0) return;
  await db.syncChanges.bulkDelete(rows.map((c) => c.id));
}

/** 取待推送的变更 */
export async function listPending(accountId: string, limit = 500): Promise<SyncChange[]> {
  return db.syncChanges
    .where('accountId')
    .equals(accountId)
    .limit(limit)
    .toArray();
}

/** 待推送变更条数 */
export async function pendingCount(accountId: string): Promise<number> {
  return db.syncChanges.where('accountId').equals(accountId).count();
}
