import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/database';
import { ensureSeeded } from '../db/seed';
import { canAccessWarehouse, hashPassword, hasPermission } from '../db/auth';
import { qtyToMilli, yuanToMilli } from '../db/money';
import {
  createOpeningStockDocument,
  createProduct,
  findProductByBarcode,
  getStockSummary,
} from '../db/repositories/masterData';
import type { Product } from '../db/types';

async function resetDb(): Promise<void> {
  await db.delete();
  await db.open();
  await ensureSeeded();
}

function productInput(overrides: Partial<Product> = {}): Omit<Product, 'id' | 'accountId' | 'createdAt' | 'updatedAt' | 'code'> & { code?: string } {
  return {
    name: '测试商品', categoryId: '', warehouseId: '', shelf: '', unit: '套', spec: '',
    productPartsNo: '', color: '', barcode: '', minStockMilli: 0, costPriceMilli: 0,
    salePriceMilli: 0, isGift: false, disabled: false, privateFlag: false, imageDataUrl: '',
    batchEnabled: false, defaultBatchNo: '', productionDate: '', expiryDate: '',
    costMethod: 'weighted_average', isKit: false, ...overrides,
  };
}

describe('M1 基础数据与期初建账', () => {
  beforeEach(resetDb);

  it('初始化幂等且含默认账套、角色与管理员', async () => {
    await ensureSeeded();
    expect(await db.accountSets.count()).toBe(1);
    expect(await db.roles.count()).toBe(6);
    const admin = await db.operators.where('username').equals('admin').first();
    expect(admin).toBeDefined();
    expect(admin!.passwordHash).not.toBe('admin123');
  });

  it('按分类前缀 + 6 位流水自动生成商品编号，且支持扫码带出', async () => {
    const account = (await db.accountSets.toArray())[0];
    const category = (await db.categories.where('accountId').equals(account.id).toArray())
      .sort((a, b) => a.sortOrder - b.sortOrder)[0];
    const warehouse = (await db.warehouses.where('accountId').equals(account.id).toArray())[0];

    const first = await createProduct(account.id, productInput({
      name: '蓝色防盗盖', categoryId: category.id, warehouseId: warehouse.id, barcode: '6923679162289',
    }), 'op-1', 'admin');
    const second = await createProduct(account.id, productInput({
      name: '米白270g/60', categoryId: category.id, warehouseId: warehouse.id,
    }), 'op-1', 'admin');

    expect(first.code).toBe('SP000001');
    expect(second.code).toBe('SP000002');
    const scanned = await findProductByBarcode(account.id, '6923679162289');
    expect(scanned?.name).toBe('蓝色防盗盖');
    await expect(createProduct(account.id, productInput({
      name: '重复编号', code: 'SP000001', categoryId: category.id, warehouseId: warehouse.id,
    }), 'op-1', 'admin')).rejects.toThrow('已存在');
  });

  it('期初入库单写入批次与流水，库存快照闭环一致', async () => {
    const account = (await db.accountSets.toArray())[0];
    const category = (await db.categories.where('accountId').equals(account.id).toArray())
      .sort((a, b) => a.sortOrder - b.sortOrder)[0];
    const warehouse = (await db.warehouses.where('accountId').equals(account.id).toArray())[0];
    const product = await createProduct(account.id, productInput({
      name: '乌线270g/60', categoryId: category.id, warehouseId: warehouse.id, unit: '粒',
    }), 'op-1', 'admin');

    const doc = await createOpeningStockDocument({
      accountId: account.id, date: '2026-12-28', warehouseId: warehouse.id,
      operatorId: 'op-1', operatorName: 'admin', remark: '期初建账',
      items: [{ productId: product.id, qtyMilli: qtyToMilli(120), priceMilli: yuanToMilli(7) }],
    });
    expect(doc.no).toBe('RK2612280001');
    expect(doc.isOpening).toBe(true);
    expect(doc.remark).toContain('期初');

    const summary = await getStockSummary(account.id);
    expect(summary.get(product.id)?.qtyMilli).toBe(qtyToMilli(120));
    expect(summary.get(product.id)?.valueMilli).toBe(yuanToMilli(840));

    const flows = await db.stockFlows.where('docId').equals(doc.id).toArray();
    expect(flows).toHaveLength(1);
    expect(flows[0].isOpening).toBe(true);
    expect(await db.auditLogs.where('targetId').equals(doc.id).count()).toBe(1);
  });

  it('权限与密码哈希按确认口径工作', async () => {
    const admin = (await db.operators.where('username').equals('admin').first())!;
    const role = (await db.roles.get(admin.roleId))!;
    expect(hasPermission(admin, role, 'action.editTemplate')).toBe(true);
    expect(hasPermission(admin, { ...role, permissions: ['action.view'] }, 'action.edit')).toBe(false);
    expect(canAccessWarehouse({ ...admin, warehouseIds: ['wh-1'] }, 'wh-1')).toBe(true);
    expect(canAccessWarehouse({ ...admin, warehouseIds: ['wh-1'] }, 'wh-2')).toBe(false);
    expect(await hashPassword('admin123', admin.salt)).toBe(admin.passwordHash);
  });
});
