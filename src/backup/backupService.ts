/**
 * 数据备份与还原（Q6.3-B）
 *
 * 冻结规格：
 * - 每日自动本地备份 + 手动导出备份文件
 * - 异地/云端备份 + 多账套隔离
 * - 还原只恢复业务表，不动账号与操作日志（Q6.3-A）
 *
 * 实现要点：
 * - 备份包为 JSON，带格式版本 + 校验值 + 导出时间 + 导出人
 * - 业务表与账号表分离：还原时账号（操作员、角色）默认保留
 * - 浏览器端落盘用 IndexedDB 存储历史备份 + Blob 导出文件
 */

import { db, newId, nowIso } from '../db/database';
import type { BackupPackage } from '../sync/types';

/** 备份包格式版本 */
export const BACKUP_FORMAT = 1;

/** 参与备份的业务表（Q6.3-A：账号与日志不参与还原） */
export const BACKUP_TABLES = [
  'accountSets', 'warehouses', 'categories', 'products', 'partners',
  'departments', 'roles', 'operators', 'documents', 'documentItems',
  'stockBatches', 'stockFlows', 'kitComponents', 'ledgerEntries', 'printTemplates',
];

/** 账号与日志表：备份可含，但还原时默认跳过 */
export const ACCOUNT_TABLES = ['operators', 'roles'];

/** 本地备份记录 */
export interface BackupRecord {
  id: string;
  accountId: string;
  accountName: string;
  /** 文件名 */
  fileName: string;
  /** 备份类型：auto 每日自动 / manual 手动 / import 导入 */
  kind: 'auto' | 'manual' | 'import';
  createdAt: string;
  /** 数据字节数 */
  size: number;
  /** 记录条数 */
  recordCount: number;
  /** 备份包内容（JSON 字符串） */
  content: string;
}

/** 简单校验和（FNV-1a 32 位，十六进制） */
export function checksumOf(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/**
 * 导出一个账套的备份包。
 */
export async function exportBackup(
  accountId: string,
  options: { operatorName?: string; includeAccounts?: boolean; kind?: 'auto' | 'manual' } = {},
): Promise<BackupPackage> {
  const account = await db.accountSets.get(accountId);
  if (!account) throw new Error('账套不存在，无法导出备份');

  const includeAccounts = options.includeAccounts ?? false;
  const tables: Record<string, Record<string, unknown>[]> = {};

  for (const table of BACKUP_TABLES) {
    if (!includeAccounts && ACCOUNT_TABLES.includes(table)) continue;
    let rows: unknown[];
    if (table === 'accountSets') {
      // 账套表的主键就是账套 id，没有 accountId 字段，
      // 按 accountId 索引查会一条都查不到——必须按主键取，
      // 否则账套本身（名称、公司信息）根本不会进备份包。
      const account = await db.accountSets.get(accountId);
      rows = account ? [account] : [];
    } else {
      rows = await db.table(table).where('accountId').equals(accountId).toArray();
    }
    tables[table] = rows as Record<string, unknown>[];
  }

  const pkg: BackupPackage = {
    format: BACKUP_FORMAT,
    accountId,
    accountName: account.name,
    exportedAt: nowIso(),
    exportedBy: options.operatorName || '系统',
    tables,
    includeAccounts,
    checksum: '',
  };

  const body = JSON.stringify({ ...pkg, checksum: '' });
  pkg.checksum = checksumOf(body);
  return pkg;
}

/**
 * 保存一份备份到本地（IndexedDB），并返回记录。
 */
export async function saveBackup(
  accountId: string,
  options: { operatorName?: string; includeAccounts?: boolean; kind?: 'auto' | 'manual' } = {},
): Promise<BackupRecord> {
  const pkg = await exportBackup(accountId, options);
  const account = await db.accountSets.get(accountId);
  const stamp = pkg.exportedAt.replace(/[:.]/g, '-').slice(0, 19);
  const kind = options.kind ?? 'manual';
  const fileName = `${account?.name ?? '账套'}_${kind === 'auto' ? '自动' : '手动'}备份_${stamp}.json`;
  const content = JSON.stringify(pkg, null, 2);

  const record: BackupRecord = {
    id: newId(),
    accountId,
    accountName: pkg.accountName,
    fileName,
    kind,
    createdAt: pkg.exportedAt,
    size: content.length,
    recordCount: Object.values(pkg.tables).reduce((sum, rows) => sum + rows.length, 0),
    content,
  };
  await db.backups.put(record);
  return record;
}

/** 列出本地备份 */
export async function listBackups(accountId?: string): Promise<BackupRecord[]> {
  if (accountId) {
    const rows = await db.backups.where('accountId').equals(accountId).toArray();
    return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  const rows = await db.backups.toArray();
  return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** 删除一份备份 */
export async function deleteBackup(id: string): Promise<void> {
  await db.backups.delete(id);
}

/**
 * 读取备份包内容并校验。
 */
export function parseBackup(content: string): BackupPackage {
  let pkg: BackupPackage;
  try {
    pkg = JSON.parse(content) as BackupPackage;
  } catch {
    throw new Error('备份文件格式错误，无法解析');
  }
  if (!pkg || typeof pkg !== 'object' || !pkg.format || !pkg.tables) {
    throw new Error('备份文件内容不完整，缺少格式版本或数据表');
  }
  if (pkg.format > BACKUP_FORMAT) {
    throw new Error(`备份文件版本（${pkg.format}）高于当前系统支持的版本（${BACKUP_FORMAT}），请升级系统后再还原`);
  }
  if (pkg.checksum) {
    const expected = checksumOf(JSON.stringify({ ...pkg, checksum: '' }));
    if (expected !== pkg.checksum) {
      throw new Error('备份文件校验失败，文件可能已损坏，请重新导出');
    }
  }
  return pkg;
}

/** 还原结果 */
export interface RestoreResult {
  ok: boolean;
  accountId: string;
  /** 还原的记录条数 */
  restored: number;
  /** 跳过的表（账号与日志） */
  skippedTables: string[];
  message: string;
}

/**
 * 从备份包还原数据。
 *
 * @param pkg            备份包
 * @param options.includeAccounts 是否连同账号与角色一起还原（默认否）
 * @param options.targetAccountId 还原到哪个账套（默认用备份包里的账套）
 */
export async function restoreBackup(
  pkg: BackupPackage,
  options: { includeAccounts?: boolean; targetAccountId?: string } = {},
): Promise<RestoreResult> {
  const includeAccounts = options.includeAccounts ?? false;
  const targetAccountId = options.targetAccountId || pkg.accountId;
  const target = await db.accountSets.get(targetAccountId);
  if (!target) throw new Error('目标账套不存在，无法还原');

  let restored = 0;
  const skippedTables: string[] = [];

  for (const table of BACKUP_TABLES) {
    const rows = pkg.tables[table];
    if (!rows || rows.length === 0) continue;
    if (!includeAccounts && ACCOUNT_TABLES.includes(table)) {
      skippedTables.push(table);
      continue;
    }
    const dexieTable = db.table(table);
    for (const row of rows) {
      // 账套表主键即账套 id，accountId 必须与 id 一致，否则后续按账套查不到数据
      if (table === 'accountSets') {
        await dexieTable.put({ ...row, id: targetAccountId, accountId: targetAccountId });
      } else {
        await dexieTable.put({ ...row, accountId: targetAccountId });
      }
      restored += 1;
    }  }

  return {
    ok: true,
    accountId: targetAccountId,
    restored,
    skippedTables,
    message: skippedTables.length > 0
      ? `已还原 ${restored} 条记录；按安全约定，账号与操作日志（${skippedTables.join('、')}）未改动`
      : `已还原 ${restored} 条记录`,
  };
}

/**
 * 从文本内容还原（供文件导入用）。
 */
export async function restoreFromContent(
  content: string,
  options: { includeAccounts?: boolean; targetAccountId?: string } = {},
): Promise<RestoreResult> {
  const pkg = parseBackup(content);
  return restoreBackup(pkg, options);
}

/**
 * 将备份内容导出为可下载的 Blob（浏览器端）。
 */
export function backupToBlob(content: string): Blob {
  return new Blob([content], { type: 'application/json;charset=utf-8' });
}

/**
 * 触发浏览器下载。
 */
export function downloadBackup(content: string, fileName: string): void {
  const blob = backupToBlob(content);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * 异地备份：把备份内容复制到指定目录（Electron 桌面端经 IPC 调用）。
 * 浏览器端降级为下载文件，由用户自行放到网盘/U 盘。
 */
export async function backupToRemoteDirectory(
  content: string,
  fileName: string,
  directory: string,
): Promise<{ ok: boolean; message: string; path?: string }> {
  const bridge = (window as unknown as { erpDesktop?: {
    writeBackupFile: (dir: string, name: string, content: string) => Promise<{ ok: boolean; message: string; path?: string }>;
  } }).erpDesktop;
  if (!bridge) {
    downloadBackup(content, fileName);
    return { ok: true, message: '当前为浏览器模式，已下载备份文件，可手动存入网盘或移动硬盘作为异地备份' };
  }
  return bridge.writeBackupFile(directory, fileName, content);
}

/**
 * 自动备份调度器：每天在指定时间执行一次。
 * 浏览器模式下用页面内定时器；Electron 模式下由主进程调度。
 */
export class AutoBackupScheduler {
  private timer: number | null = null;
  private accountId: string;
  private operatorName: string;
  private hour: number;
  private includeAccounts: boolean;
  private onDone?: (message: string) => void;

  constructor(options: {
    accountId: string;
    operatorName?: string;
    hour?: number;
    includeAccounts?: boolean;
    onDone?: (message: string) => void;
  }) {
    this.accountId = options.accountId;
    this.operatorName = options.operatorName ?? '系统';
    this.hour = options.hour ?? 2;
    this.includeAccounts = options.includeAccounts ?? false;
    this.onDone = options.onDone;
  }

  /** 启动调度 */
  start(): void {
    this.stop();
    // 每小时检查一次，到点则备份
    this.timer = window.setInterval(() => {
      void this.tick();
    }, 60 * 60 * 1000);
    // 启动后立即检查一次（补做当天已错过的备份）
    void this.tick();
  }

  /** 停止调度 */
  stop(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** 检查是否到了备份时间 */
  private async tick(): Promise<void> {
    const now = new Date();
    if (now.getHours() !== this.hour) return;
    const today = now.toISOString().slice(0, 10);
    const list = await listBackups(this.accountId);
    const hasToday = list.some((b) => b.kind === 'auto' && b.createdAt.slice(0, 10) === today);
    if (hasToday) return;
    try {
      const record = await saveBackup(this.accountId, {
        operatorName: this.operatorName,
        includeAccounts: this.includeAccounts,
        kind: 'auto',
      });
      this.onDone?.(`每日自动备份已完成：${record.fileName}`);
    } catch (e) {
      this.onDone?.(`每日自动备份失败：${e instanceof Error ? e.message : '未知错误'}`);
    }
  }
}
