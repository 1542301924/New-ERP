/**
 * 局域网同步 · 合并算法
 *
 * 冻结规格：Q6.2-B「按单据/字段级版本号自动合并，库存变更以事务流水重放」。
 *
 * 合并策略分三类：
 * 1. 状态表（商品/客户/仓库/单据主表…）→ 字段级版本号比较，逐字段取新。
 *    版本号相同时以「变更 id 字典序」作为确定性 tie-break，保证多端收敛到同一结果。
 * 2. 事实表（单据明细/库存流水）→ 按 id 并集去重，永不覆盖（内容只增不改）。
 * 3. 派生表（库存批次）→ 不参与合并，由 stockFlows 重放重算。
 */

import {
  DELETED_FIELD,
  FACT_TABLES,
  type MergeConflict,
  type SyncChange,
  type SyncRecord,
  type SyncTable,
} from './types';

/** 字段值比较：区分 null/undefined，其余按 JSON 序列化比较 */
export function isSameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || a === undefined || b === null || b === undefined) return false;
  if (typeof a === 'object' || typeof b === 'object') {
    return JSON.stringify(a) === JSON.stringify(b);
  }
  return false;
}

/**
 * 取两个版本号中的较大者；相等时用**字段内容**做确定性 tie-break。
 *
 * 注意：不能用「本地更新时间 vs 远端变更 id」比较——两者不在同一比较域，
 * 各端独立计算会得到不同结果，破坏收敛。这里改用两侧都已知的字段值：
 * 内容字典序较大者胜出，任何一端拿到同一对值都会得出同一结论。
 */
export function pickNewer(
  localVersion: number,
  localValue: unknown,
  remoteVersion: number,
  remoteValue: unknown,
): 'local' | 'remote' {
  if (remoteVersion > localVersion) return 'remote';
  if (localVersion > remoteVersion) return 'local';
  if (isSameValue(localValue, remoteValue)) return 'local';
  const localText = JSON.stringify(localValue ?? null);
  const remoteText = JSON.stringify(remoteValue ?? null);
  return remoteText > localText ? 'remote' : 'local';
}

/**
 * 字段级合并：把远端变更合并进本地记录。
 *
 * @param local   本地当前记录
 * @param remote  远端变更（含字段级版本号）
 * @param table   表名（用于中文提示）
 * @param entityId 记录 id
 */
export function mergeRecord(
  local: SyncRecord | null,
  remote: SyncChange,
  table: string,
  entityId: string,
): { merged: SyncRecord; changed: boolean; conflicts: MergeConflict[] } {
  const conflicts: MergeConflict[] = [];

  // 本地不存在 → 直接采用远端
  if (!local) {
    return {
      merged: {
        id: entityId,
        data: { ...remote.payload },
        fieldVersions: { ...remote.fieldVersions },
        version: remote.version,
        deleted: remote.op === 'delete',
        updatedAt: remote.createdAt,
      },
      changed: true,
      conflicts,
    };
  }

  const data: Record<string, unknown> = { ...local.data };
  const fieldVersions: Record<string, number> = { ...local.fieldVersions };
  let changed = false;

  // 删除墓碑参与字段级比较
  const remoteDeleted = remote.op === 'delete';
  const localDeleted = local.deleted;
  const remoteDeletedVersion = remote.fieldVersions[DELETED_FIELD] ?? remote.version;
  const localDeletedVersion = local.fieldVersions[DELETED_FIELD] ?? 0;

  const deletedWinner = pickNewer(
    localDeletedVersion,
    localDeleted,
    remoteDeletedVersion,
    remoteDeleted,
  );

  for (const [field, remoteValue] of Object.entries(remote.payload)) {
    const remoteVersion = remote.fieldVersions[field] ?? remote.version;
    const localVersion = fieldVersions[field] ?? 0;
    const winner = pickNewer(localVersion, data[field], remoteVersion, remoteValue);

    if (winner === 'remote') {
      if (!isSameValue(data[field], remoteValue)) {
        conflicts.push({
          table,
          entityId,
          field,
          localVersion,
          remoteVersion,
          reason: `字段「${field}」双方均已修改，采用版本较新的一方`,
        });
      }
      data[field] = remoteValue;
      fieldVersions[field] = remoteVersion;
      changed = true;
    } else {
      // 本地更新：保留本地值，但记录冲突供用户查看
      if (!isSameValue(data[field], remoteValue)) {
        conflicts.push({
          table,
          entityId,
          field,
          localVersion,
          remoteVersion,
          reason: `字段「${field}」双方均已修改，保留本机较新版本`,
        });
      }
    }
  }

  // 处理删除
  const finalDeleted = deletedWinner === 'remote' ? remoteDeleted : localDeleted;
  if (deletedWinner === 'remote' && remoteDeleted !== localDeleted) changed = true;
  fieldVersions[DELETED_FIELD] = Math.max(localDeletedVersion, remoteDeletedVersion);

  const mergedVersion = Math.max(local.version, remote.version);
  if (mergedVersion > local.version) changed = true;

  return {
    merged: {
      id: entityId,
      data,
      fieldVersions,
      version: mergedVersion,
      deleted: finalDeleted,
      updatedAt: remote.createdAt > local.updatedAt ? remote.createdAt : local.updatedAt,
    },
    changed,
    conflicts,
  };
}

/**
 * 事实表合并：按 id 并集去重。
 * 事实表内容只增不改（单据明细、库存流水），因此不存在字段冲突。
 */
export function mergeFactRecords(
  local: SyncRecord[],
  remote: SyncChange[],
): { merged: SyncRecord[]; added: number } {
  const map = new Map<string, SyncRecord>();
  for (const item of local) map.set(item.id, item);
  let added = 0;
  for (const change of remote) {
    if (map.has(change.entityId)) continue;
    map.set(change.entityId, {
      id: change.entityId,
      data: { ...change.payload },
      fieldVersions: { ...change.fieldVersions },
      version: change.version,
      deleted: false,
      updatedAt: change.createdAt,
    });
    added += 1;
  }
  return { merged: [...map.values()], added };
}

/**
 * 单号流水合并：取两端最大值，避免多端生成重号。
 */
export function mergeSequence(local: number, remote: number): number {
  return Math.max(local, remote);
}

/**
 * 汇总一批变更的冲突（去重后返回），用于同步结果展示。
 */
export function summarizeConflicts(conflicts: MergeConflict[]): MergeConflict[] {
  const seen = new Set<string>();
  const out: MergeConflict[] = [];
  for (const c of conflicts) {
    const key = `${c.table}:${c.entityId}:${c.field}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(c);
  }
  return out;
}

/** 是否为事实表 */
export function isFactTable(table: SyncTable): boolean {
  return FACT_TABLES.includes(table);
}
