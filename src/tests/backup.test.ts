/**
 * 数据备份与还原验证（Q6.3-B / Q6.3-A）
 *
 * 覆盖冻结规格的关键性质：
 * 1. 备份包带格式版本 + 校验值，损坏文件必须被拒（不能还原出错数据）
 * 2. 还原只恢复业务表，**不动账号与角色**（Q6.3-A）
 * 3. 多账套隔离：备份与还原都不串账套
 * 4. 异地备份：桌面端走 IPC 写目录，浏览器端降级为下载
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { db, newId, nowIso } from '../db/database';
import {
  ACCOUNT_TABLES,
  BACKUP_FORMAT,
  BACKUP_TABLES,
  backupToRemoteDirectory,
  checksumOf,
  deleteBackup,
  exportBackup,
  listBackups,
  parseBackup,
  restoreBackup,
  restoreFromContent,
  saveBackup,
} from '../backup/backupService';
import type { AccountSet, Operator, Product, Role } from '../db/types';

const ACCOUNT_A = 'acct-backup-a';
const ACCOUNT_B = 'acct-backup-b';

async function seedAccount(accountId: string, name: string): Promise<AccountSet> {
  const account: AccountSet = {
    id: accountId,
    name,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  } as AccountSet;
  await db.accountSets.put(account);
  return account;
}

async function seedOperator(accountId: string, username: string): Promise<Operator> {
  const op = {
    id: newId(),
    accountId,
    username,
    displayName: username,
    roleIds: [],
    passwordHash: 'hash',
    salt: 'salt',
    enabled: true,
    createdAt: nowIso(),
  } as unknown as Operator;
  await db.operators.put(op);
  return op;
}

async function seedProduct(accountId: string, code: string, name: string): Promise<Product> {
  const p = {
    id: newId(),
    accountId,
    code,
    name,
    unit: '套',
    categoryId: '',
    warehouseId: '',
    createdAt: nowIso(),
    updatedAt: nowIso(),
  } as unknown as Product;
  await db.products.put(p);
  return p;
}

describe('备份包格式与校验', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
    await seedAccount(ACCOUNT_A, '账套甲');
  });

  afterEach(async () => {
    await db.delete();
  });

  it('导出的备份包带格式版本、导出人与校验值', async () => {
    const pkg = await exportBackup(ACCOUNT_A, { operatorName: '张三' });
    expect(pkg.format).toBe(BACKUP_FORMAT);
    expect(pkg.accountId).toBe(ACCOUNT_A);
    expect(pkg.exportedBy).toBe('张三');
    expect(pkg.checksum).toHaveLength(8);
    expect(Object.keys(pkg.tables).length).toBeGreaterThan(0);
  });

  it('默认不把账号与角色放进备份包', async () => {
    const pkg = await exportBackup(ACCOUNT_A);
    for (const table of ACCOUNT_TABLES) {
      expect(pkg.tables[table]).toBeUndefined();
    }
  });

  it('勾选「包含账号与角色」后账号表才会进备份包', async () => {
    await seedOperator(ACCOUNT_A, 'admin');
    const pkg = await exportBackup(ACCOUNT_A, { includeAccounts: true });
    expect(pkg.tables.operators.length).toBeGreaterThan(0);
    expect(pkg.tables.roles).toBeDefined();
  });

  it('内容被篡改时校验失败并拒绝还原', async () => {
    await seedProduct(ACCOUNT_A, '20000001', '库存1');
    const pkg = await exportBackup(ACCOUNT_A);
    const tampered = JSON.stringify({ ...pkg, tables: { ...pkg.tables, products: [] } });
    expect(() => parseBackup(tampered)).toThrow(/校验失败/);
  });

  it('不是合法 JSON 时给出明确报错', () => {
    expect(() => parseBackup('这不是 JSON')).toThrow(/格式错误/);
  });

  it('备份文件版本高于系统支持版本时拒绝还原', () => {
    const pkg = { format: BACKUP_FORMAT + 1, accountId: ACCOUNT_A, tables: {}, checksum: '' };
    expect(() => parseBackup(JSON.stringify(pkg))).toThrow(/高于当前系统支持的版本/);
  });

  it('校验值算法稳定，同内容同结果', () => {
    expect(checksumOf('abc')).toBe(checksumOf('abc'));
    expect(checksumOf('abc')).not.toBe(checksumOf('abd'));
  });
});

describe('本地备份记录管理', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
    await seedAccount(ACCOUNT_A, '账套甲');
    await seedAccount(ACCOUNT_B, '账套乙');
  });

  afterEach(async () => {
    await db.delete();
  });

  it('保存后可在本地备份记录中列出，且按时间倒序', async () => {
    await saveBackup(ACCOUNT_A, { operatorName: '甲' });
    await saveBackup(ACCOUNT_A, { operatorName: '乙' });
    const list = await listBackups(ACCOUNT_A);
    expect(list.length).toBe(2);
    expect(list[0].createdAt >= list[1].createdAt).toBe(true);
  });

  it('多账套隔离：A 账套看不到 B 账套的备份', async () => {
    await saveBackup(ACCOUNT_A);
    await saveBackup(ACCOUNT_B);
    expect((await listBackups(ACCOUNT_A)).length).toBe(1);
    expect((await listBackups(ACCOUNT_B)).length).toBe(1);
    expect((await listBackups()).length).toBe(2);
  });

  it('备份记录数与文件大小被正确统计', async () => {
    await seedProduct(ACCOUNT_A, '20000001', '库存1');
    await seedProduct(ACCOUNT_A, '20000002', '鸟线');
    const record = await saveBackup(ACCOUNT_A);
    expect(record.recordCount).toBeGreaterThanOrEqual(3); // 1 账套 + 2 商品
    expect(record.size).toBeGreaterThan(0);
    expect(record.fileName).toContain('账套甲');
  });

  it('可删除备份记录', async () => {
    const record = await saveBackup(ACCOUNT_A);
    await deleteBackup(record.id);
    expect((await listBackups(ACCOUNT_A)).length).toBe(0);
  });
});

describe('还原行为（Q6.3-A：不动账号与操作日志）', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
    await seedAccount(ACCOUNT_A, '账套甲');
  });

  afterEach(async () => {
    await db.delete();
  });

  it('还原后业务数据回到备份时的状态', async () => {
    await seedProduct(ACCOUNT_A, '20000001', '库存1');
    const pkg = await exportBackup(ACCOUNT_A);

    // 备份之后修改业务数据
    const products = await db.products.where('accountId').equals(ACCOUNT_A).toArray();
    await db.products.update(products[0].id, { name: '被改坏了' } as Partial<Product>);

    const result = await restoreBackup(pkg);
    expect(result.ok).toBe(true);
    expect(result.restored).toBeGreaterThan(0);

    const after = await db.products.get(products[0].id);
    expect(after?.name).toBe('库存1');
  });

  it('默认不还原账号与角色，并在结果中说明跳过了哪些表', async () => {
    await seedOperator(ACCOUNT_A, 'admin');
    const role = { id: newId(), accountId: ACCOUNT_A, name: '管理员', permissions: [] } as unknown as Role;
    await db.roles.put(role);

    const pkg = await exportBackup(ACCOUNT_A, { includeAccounts: true });
    // 备份之后把管理员改了
    await db.operators.update((await db.operators.where('accountId').equals(ACCOUNT_A).first())!.id, {
      displayName: '改名了',
    } as Partial<Operator>);

    const result = await restoreBackup(pkg);
    expect(result.skippedTables).toEqual(expect.arrayContaining(ACCOUNT_TABLES));
    expect(result.message).toContain('未改动');

    // 账号与角色保持备份之后的现状，不被还原覆盖
    const op = await db.operators.where('accountId').equals(ACCOUNT_A).first();
    expect(op?.displayName).toBe('改名了');
  });

  it('显式要求时账号与角色也会被还原', async () => {
    await seedOperator(ACCOUNT_A, 'admin');
    const pkg = await exportBackup(ACCOUNT_A, { includeAccounts: true });
    await db.operators.update((await db.operators.where('accountId').equals(ACCOUNT_A).first())!.id, {
      displayName: '改名了',
    } as Partial<Operator>);

    const result = await restoreBackup(pkg, { includeAccounts: true });
    expect(result.skippedTables).toHaveLength(0);
    const op = await db.operators.where('accountId').equals(ACCOUNT_A).first();
    expect(op?.displayName).toBe('admin');
  });

  it('可从文本内容还原（导入备份文件路径）', async () => {
    await seedProduct(ACCOUNT_A, '20000001', '库存1');
    const record = await saveBackup(ACCOUNT_A);
    const result = await restoreFromContent(record.content);
    expect(result.ok).toBe(true);
    expect(result.restored).toBeGreaterThan(0);
  });

  it('目标账套不存在时明确报错', async () => {
    const pkg = await exportBackup(ACCOUNT_A);
    await expect(restoreBackup(pkg, { targetAccountId: 'acct-not-exist' })).rejects.toThrow(/目标账套不存在/);
  });

  it('备份涉及的表都受还原逻辑管辖', () => {
    expect(BACKUP_TABLES).toContain('products');
    expect(BACKUP_TABLES).toContain('documents');
    expect(BACKUP_TABLES).toContain('stockFlows');
  });
});

describe('异地备份（桌面端 IPC / 浏览器端降级）', () => {
  const originalBridge = (globalThis as unknown as { window?: unknown }).window;

  afterEach(() => {
    if (originalBridge) {
      (globalThis as unknown as { window: unknown }).window = originalBridge;
    } else {
      delete (globalThis as unknown as { window?: unknown }).window;
    }
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('桌面端：走 IPC 写入指定目录', async () => {
    const writeBackupFile = vi.fn().mockResolvedValue({ ok: true, message: '已保存', path: 'D:\\backup\\a.json' });
    (globalThis as unknown as { window: unknown }).window = {
      erpDesktop: { writeBackupFile },
    };

    const result = await backupToRemoteDirectory('{"a":1}', 'a.json', 'D:\\backup');
    expect(writeBackupFile).toHaveBeenCalledWith('D:\\backup', 'a.json', '{"a":1}');
    expect(result.ok).toBe(true);
    expect(result.path).toBe('D:\\backup\\a.json');
  });

  it('浏览器端：降级为下载文件并给出可读提示', async () => {
    // 浏览器环境：没有 erpDesktop 桥接
    (globalThis as unknown as { window: unknown }).window = {};
    const click = vi.fn();
    const anchor = { click, style: {}, href: '', download: '' };
    vi.stubGlobal('document', {
      createElement: vi.fn(() => anchor),
      body: { appendChild: vi.fn(), removeChild: vi.fn() },
    });
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn(() => 'blob:test'),
      revokeObjectURL: vi.fn(),
    });

    const result = await backupToRemoteDirectory('{"a":1}', 'a.json', 'D:\\backup');
    expect(result.ok).toBe(true);
    expect(result.message).toContain('浏览器模式');
    expect(result.message).toContain('异地备份');
    expect(anchor.download).toBe('a.json');
    expect(click).toHaveBeenCalled();
  });
});
