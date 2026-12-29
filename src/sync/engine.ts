/**
 * 局域网同步 · 同步引擎
 *
 * 一次完整同步的流程：
 * 1. 拉取远端变更（增量）
 * 2. 合并到本地（字段级版本号合并 / 事实表并集）
 * 3. 写回本地库
 * 4. 库存重放：由合并后的全量流水重算批次
 * 5. 推送本地待同步变更
 *
 * 离线优先（Q6.1-D）：任何一步失败都只提示，不阻断本地开单。
 */

import { db, newId, nowIso } from '../db/database';
import type { StockBatch, StockFlow } from '../db/types';
import {
  bumpFieldVersions,
  clearPendingByIds,
  getDeviceId,
  getFieldVersions,
  listPending,
  nextVersion,
  observeVersion,
  pendingCount,
} from './capture';
import { isFactTable, mergeRecord, summarizeConflicts } from './merge';
import { replayStockBatches } from './replay';
import { dedupeDocumentNos } from './documentNo';
import {
  DELETED_FIELD,
  type MergeConflict,
  type SyncChange,
  type SyncPullPayload,
  type SyncPullResult,
  type SyncPushPayload,
  type SyncPushResult,
  type SyncResult,
  type SyncSnapshot,
  type SyncTable,
} from './types';

/** 本地同步状态（存 accountSets 之外的独立表） */
export interface SyncState {
  id: string;
  accountId: string;
  peerId: string;
  peerAddress: string;
  /** 已推送到的远端版本 */
  pushedVersion: number;
  /** 已拉取的远端版本 */
  pulledVersion: number;
  lastSyncAt: string;
  lastResult: string;
  enabled: boolean;
  autoSync: boolean;
}

export async function getSyncState(accountId: string): Promise<SyncState> {
  const id = `sync:${accountId}`;
  const existing = await db.syncStates.get(id);
  if (existing) return existing;
  const state: SyncState = {
    id,
    accountId,
    peerId: '',
    peerAddress: '',
    pushedVersion: 0,
    pulledVersion: 0,
    lastSyncAt: '',
    lastResult: '尚未同步',
    enabled: false,
    autoSync: false,
  };
  await db.syncStates.put(state);
  return state;
}

export async function saveSyncState(state: SyncState): Promise<void> {
  await db.syncStates.put(state);
}

/**
 * 重置本机的同步进度，下次同步改为「全量对齐」。
 *
 * 适用场景：
 * - 换了局域网主机（主机的账套数据与原主机不是同一份）
 * - 主机被重装 / 主机数据被清空，需要重新拉一次全量
 * - 怀疑本机与主机已经发散，需要强制对齐一次
 *
 * 只重置版本号进度，**不动本地业务数据**——本地数据仍按字段级版本号与主机合并，
 * 本机独有的修改不会被主机覆盖。
 */
export async function resetSyncProgress(accountId: string): Promise<void> {
  const state = await getSyncState(accountId);
  state.pushedVersion = 0;
  state.pulledVersion = 0;
  state.lastResult = '同步进度已重置，下次同步将全量对齐';
  await saveSyncState(state);
}

/**
 * 把主机全量快照转换成变更列表，复用同一套字段级合并逻辑。
 *
 * 服务端快照里的每条记录本身就是「已合并好的远端状态」，
 * 结构与本地 SyncRecord 一致（id / data / fieldVersions / version / deleted），
 * 因此可以直接当作一条远端变更喂给 applyChanges，
 * 保证「快照对齐」与「增量合并」两条路径得到完全一致的结论。
 */
export function snapshotToChanges(snapshot: SyncSnapshot, accountId: string): SyncChange[] {
  const out: SyncChange[] = [];
  for (const [table, records] of Object.entries(snapshot.tables ?? {})) {
    for (const record of records ?? []) {
      out.push({
        id: `snap-${table}-${record.id}-${record.version}`,
        accountId,
        table: table as SyncTable,
        entityId: record.id,
        op: record.deleted ? 'delete' : 'upsert',
        fieldVersions: { ...(record.fieldVersions ?? {}) },
        payload: { ...(record.data ?? {}) },
        version: record.version ?? 0,
        createdAt: record.updatedAt ?? snapshot.createdAt,
        deviceId: 'server',
      });
    }
  }
  return out;
}

/** 把远端变更应用到本地库 */
async function applyChanges(
  accountId: string,
  changes: SyncChange[],
): Promise<{ applied: number; conflicts: MergeConflict[]; touchedFlows: StockFlow[] }> {
  const conflicts: MergeConflict[] = [];
  let applied = 0;
  const touchedFlows: StockFlow[] = [];

  for (const change of changes) {
    if (change.accountId !== accountId) continue;

    if (isFactTable(change.table)) {
      // 事实表：按 id 并集，已存在则跳过
      const table = db.table(change.table);
      const exists = await table.get(change.entityId);
      if (!exists) {
        await table.put({ ...change.payload, id: change.entityId });
        applied += 1;
        if (change.table === 'stockFlows') {
          touchedFlows.push(change.payload as unknown as StockFlow);
        }
      }
      continue;
    }

    // 状态表：字段级合并
    const table = db.table(change.table);
    const local = await table.get(change.entityId);
    const meta = await getFieldVersions(change.table, change.entityId);
    const localRecord = local
      ? {
        id: String(local.id),
        data: { ...(local as Record<string, unknown>) },
        fieldVersions: { ...(meta?.fieldVersions ?? {}) },
        version: meta?.version ?? 0,
        deleted: meta?.deleted ?? false,
        updatedAt: String((local as Record<string, unknown>).updatedAt ?? ''),
      }
      : null;

    const result = mergeRecord(localRecord, change, change.table, change.entityId);
    conflicts.push(...result.conflicts);
    if (!result.changed) continue;

    const row = {
      ...result.merged.data,
      id: change.entityId,
      accountId,
      updatedAt: result.merged.updatedAt,
    };
    // 删除墓碑 → 直接删除该行
    if (result.merged.deleted) {
      await table.delete(change.entityId);
    } else {
      await table.put(row);
    }
    // 回写本地字段级版本号，保证下次合并时本地版本可参与比较
    await bumpFieldVersions(
      accountId,
      change.table,
      change.entityId,
      result.merged.fieldVersions,
      result.merged.version,
      result.merged.deleted,
    );
    applied += 1;
  }

  return { applied, conflicts, touchedFlows };
}

/**
 * 库存重放：对涉及流水涉及的「商品 + 仓库」组合，重算批次。
 */
export async function replayAffectedStock(
  accountId: string,
  flows: StockFlow[],
): Promise<number> {
  if (flows.length === 0) return 0;
  const keys = new Set<string>();
  for (const flow of flows) {
    keys.add(`${flow.warehouseId}|${flow.productId}`);
  }

  let replayed = 0;
  for (const key of keys) {
    const [warehouseId, productId] = key.split('|');
    const product = await db.products.get(productId);
    const method = product?.costMethod ?? 'weighted_average';
    const allFlows = await db.stockFlows
      .where('productId')
      .equals(productId)
      .filter((f) => f.accountId === accountId && f.warehouseId === warehouseId)
      .toArray();

    const result = replayStockBatches({
      accountId,
      warehouseId,
      productId,
      costMethod: method,
      flows: allFlows,
    });

    // 清掉该商品在该仓库的旧批次，再写入重放结果
    const oldBatches = await db.stockBatches
      .where('productId')
      .equals(productId)
      .filter((b) => b.accountId === accountId && b.warehouseId === warehouseId)
      .toArray();
    for (const batch of oldBatches) {
      if (!result.batches.some((b) => b.id === batch.id)) {
        await db.stockBatches.delete(batch.id);
      }
    }
    for (const batch of result.batches) {
      const existing = await db.stockBatches.get(batch.id);
      if (existing) {
        await db.stockBatches.update(batch.id, {
          qtyMilli: batch.qtyMilli,
          costPriceMilli: batch.costPriceMilli,
          updatedAt: nowIso(),
        });
      } else {
        await db.stockBatches.put(batch);
      }
    }
    replayed += 1;
  }
  return replayed;
}

/**
 * 执行一次完整同步。
 */
export async function runSync(
  accountId: string,
  transport: {
    pull: (payload: SyncPullPayload) => Promise<SyncPullResult>;
    push: (payload: SyncPushPayload) => Promise<SyncPushResult>;
  },
): Promise<SyncResult> {
  const started = Date.now();
  const state = await getSyncState(accountId);
  const deviceId = getDeviceId();

  try {
    // 1. 拉取
    // 首次接入主机时（本地还没同步过任何版本）直接取全量快照：
    // 主机的变更日志可能被裁剪，增量拉取拿不全；快照一次对齐更可靠。
    // 之后都走增量，避免每次都传全量数据。
    const isFirstSync = state.pulledVersion === 0;
    const pulled = await transport.pull({
      accountId,
      deviceId,
      sinceVersion: state.pulledVersion,
      full: isFirstSync,
    });

    if (!pulled.ok) {
      return {
        ok: false, pulled: 0, pushed: 0, applied: 0, conflicts: [], replayedItems: 0,
        renamedDocs: 0,
        durationMs: Date.now() - started,
        message: pulled.message || '拉取失败，请检查局域网主机地址与网络',
      };
    }

    // 2-3. 合并并应用
    const snapshotChanges = pulled.snapshot
      ? snapshotToChanges(pulled.snapshot, accountId)
      : [];
    const applied = await applyChanges(accountId, [
      ...(pulled.changes ?? []),
      ...snapshotChanges,
    ]);
    // 观察远端版本号：让本机后续产生的版本号一定大于已见过的远端版本，
    // 否则本机改动会被旧版本覆盖。
    for (const change of [...(pulled.changes ?? []), ...snapshotChanges]) {
      observeVersion(change.version);
    }

    // 4. 库存重放
    const replayedItems = await replayAffectedStock(accountId, applied.touchedFlows);

    // 4.5 单号去重：多机离线开单可能开出同一单号，按确定性规则消解
    const renamedDocs = await dedupeDocumentNos(accountId);

    // 5. 推送本地变更
    const pending = await listPending(accountId);
    let pushed = 0;
    if (pending.length > 0) {
      const pushedResult = await transport.push({
        accountId,
        deviceId,
        changes: pending,
        baseVersion: state.pushedVersion,
      });
      if (pushedResult.ok) {
        pushed = pending.length;
        // 按**变更 id**清除，不能按版本号比较：
        // 服务端的 serverVersion 与客户端的 version 属于不同计数域，
        // 混用会删错或漏删记录。
        await clearPendingByIds(accountId, pushedResult.accepted ?? pending.map((c) => c.id));
        state.pushedVersion = pushedResult.serverVersion;
      }
    }

    state.pulledVersion = Math.max(state.pulledVersion, pulled.serverVersion);
    state.lastSyncAt = nowIso();
    const conflicts = summarizeConflicts(applied.conflicts);
    const parts: string[] = [];
    parts.push(conflicts.length > 0 ? `${conflicts.length} 处字段冲突已按版本自动合并` : '无冲突');
    if (renamedDocs > 0) parts.push(`${renamedDocs} 张单据因跨机单号重复已自动改号`);
    state.lastResult = `同步完成，${parts.join('，')}`;
    await saveSyncState(state);

    return {
      ok: true,
      pulled: (pulled.changes?.length ?? 0) + snapshotChanges.length,
      pushed,
      applied: applied.applied,
      conflicts,
      replayedItems,
      renamedDocs,
      durationMs: Date.now() - started,
      message: state.lastResult,
    };
  } catch (e) {
    const message = e instanceof Error ? e.message : '同步失败，请检查局域网主机';
    state.lastResult = message;
    state.lastSyncAt = nowIso();
    await saveSyncState(state);
    return {
      ok: false, pulled: 0, pushed: 0, applied: 0, conflicts: [], replayedItems: 0,
      renamedDocs: 0,
      durationMs: Date.now() - started,
      message,
    };
  }
}

/** 待同步条数 */
export async function getPendingCount(accountId: string): Promise<number> {
  return pendingCount(accountId);
}

/** 生成一条手工构造的变更（供测试与导入使用） */
export function makeChange(
  accountId: string,
  table: SyncTable,
  entityId: string,
  payload: Record<string, unknown>,
  op: 'upsert' | 'delete' = 'upsert',
): SyncChange {
  const version = nextVersion();
  const fieldVersions: Record<string, number> = {};
  for (const key of Object.keys(payload)) fieldVersions[key] = version;
  if (op === 'delete') fieldVersions[DELETED_FIELD] = version;
  return {
    id: newId(),
    accountId,
    table,
    entityId,
    op,
    fieldVersions,
    payload,
    version,
    createdAt: nowIso(),
    deviceId: getDeviceId(),
  };
}

export type { StockBatch };
