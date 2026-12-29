/**
 * 局域网同步 · 基线登记
 *
 * 解决的问题：M4 之前写入的数据（初始基础资料、历史单据）没有经过
 * 仓储层登记，因此不会进入同步队列。新装机器即使点了「立即同步」，
 * 推给主机的也是空变更包 —— 主机端什么都收不到，其他机器自然拉不到数据。
 *
 * 做法：把本地已有的业务数据按「当前完整行」补登记为一次 upsert 变更，
 * 字段级版本号统一取当前版本。这样：
 * - 首次同步即可把本机全量数据推给主机；
 * - 与主机同名的记录在主机端按字段级版本号合并，不会互相覆盖；
 * - 登记是幂等的，重复执行不会产生重复变更。
 */

import { db, nowIso } from '../db/database';
import { recordChange } from './capture';
import { SYNC_TABLES, type SyncTable } from './types';

/** 按表取该账套的全部记录 */
async function rowsOfAccount(table: SyncTable, accountId: string): Promise<Record<string, unknown>[]> {
  const t = db.table(table);
  if (table === 'accountSets') {
    const row = await t.get(accountId);
    return row ? [row as unknown as Record<string, unknown>] : [];
  }
  const rows = await t.where('accountId').equals(accountId).toArray();
  return rows as unknown as Record<string, unknown>[];
}

/**
 * 为账套补登记同步基线。
 *
 * @returns 实际登记的变更条数
 */
export async function registerBaseline(accountId: string): Promise<number> {
  if (!accountId) return 0;
  let count = 0;

  for (const table of SYNC_TABLES) {
    const rows = await rowsOfAccount(table, accountId);
    for (const row of rows) {
      const id = String(row.id ?? '');
      if (!id) continue;
      // 事实表（单据明细 / 库存流水）本身即不可变事件，登记一次即可
      await recordChange(accountId, table, id, row, 'upsert');
      count += 1;
    }
  }

  return count;
}

/**
 * 判断某账套是否已有同步基线。
 *
 * 判据：syncMeta 中是否存在该账套的记录。字段级版本号表在任何一次
 * 登记（无论来自业务操作还是基线补登记）后都会有记录。
 */
export async function hasBaseline(accountId: string): Promise<boolean> {
  if (!accountId) return false;
  const count = await db.syncMeta.where('accountId').equals(accountId).count();
  return count > 0;
}

/**
 * 确保账套有同步基线：没有则补登记一次。
 *
 * 在应用启动时调用，保证「打开程序 → 立即同步」就能把本机数据推上去。
 */
export async function ensureBaseline(accountId: string): Promise<number> {
  if (!accountId) return 0;
  if (await hasBaseline(accountId)) return 0;
  return registerBaseline(accountId);
}

/** 基线登记的描述（用于同步中心展示） */
export function baselineDescription(count: number): string {
  if (count === 0) return '同步基线已就绪';
  return `已补登记 ${count} 条本地数据为同步基线`;
}

/** 供备份服务复用：基线登记时间戳 */
export function baselineStamp(): string {
  return nowIso();
}
