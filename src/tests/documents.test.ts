import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/database';
import { ensureSeeded } from '../db/seed';
import { qtyToMilli, yuanToMilli } from '../db/money';
import { createOpeningStockDocument, createProduct, createPartner, getStockSummary } from '../db/repositories/masterData';
import { approveDocument, createDocument, listDocumentItems, voidDocument } from '../db/repositories/documents';
import { saveKit } from '../db/repositories/kit';
import { getPartnerBalances } from '../db/repositories/ledger';
import type { Operator, Product } from '../db/types';

async function resetDb(): Promise<void> {
  await db.delete();
  await db.open();
  await ensureSeeded();
}

function productInput(overrides: Partial<Product> = {}): Omit<Product, 'id' | 'accountId' | 'createdAt' | 'updatedAt' | 'code' | 'isKit'> & { code?: string } {
  return {
    name: '测试商品', categoryId: '', warehouseId: '', shelf: '', unit: '件', spec: '',
    productPartsNo: '', color: '', barcode: '', minStockMilli: 0, costPriceMilli: 0,
    salePriceMilli: 0, isGift: false, disabled: false, privateFlag: false, imageDataUrl: '',
    batchEnabled: false, defaultBatchNo: '', productionDate: '', expiryDate: '',
    costMethod: 'weighted_average', ...overrides,
  };
}

describe('M2 单据开单与库存过账', () => {
  let accountId = '';
  let warehouseId = '';
  let categoryId = '';
  let operator: Operator;
  let customerId = '';

  beforeEach(async () => {
    await resetDb();
    const account = (await db.accountSets.toArray())[0];
    accountId = account.id;
    const warehouse = (await db.warehouses.where('accountId').equals(accountId).toArray())[0];
    warehouseId = warehouse.id;
    categoryId = (await db.categories.where('accountId').equals(accountId).toArray())[0].id;
    operator = (await db.operators.where('username').equals('admin').first())!;
    customerId = (await db.partners.where('accountId').equals(accountId).toArray())[0].id;
  });

  it('销售单保存后待审核，审核通过才扣库存并记应收', async () => {
    const product = await createProduct(accountId, productInput({
      name: '电机', categoryId, warehouseId, costPriceMilli: yuanToMilli(5), salePriceMilli: yuanToMilli(8),
    }), operator.id, operator.displayName);
    await createOpeningStockDocument({
      accountId, date: '2026-12-28', warehouseId, operatorId: operator.id, operatorName: operator.displayName,
      items: [{ productId: product.id, qtyMilli: qtyToMilli(100), priceMilli: yuanToMilli(5) }],
    });

    const doc = await createDocument({
      accountId, type: 'sales', date: '2026-12-28', warehouseId, partnerId: customerId,
      operatorId: operator.id, operatorName: operator.displayName,
      items: [{ productId: product.id, qtyMilli: qtyToMilli(10), priceMilli: yuanToMilli(8) }],
    });
    expect(doc.status).toBe('pending_audit');
    expect(doc.no).toBe('XS2612280001');
    expect(doc.totalAmountMilli).toBe(yuanToMilli(80));
    // 未审核不扣库存
    let summary = await getStockSummary(accountId);
    expect(summary.get(product.id)?.qtyMilli).toBe(qtyToMilli(100));

    const approved = await approveDocument(doc.id, operator);
    expect(approved.status).toBe('approved');
    expect(approved.totalCostMilli).toBe(yuanToMilli(50));
    summary = await getStockSummary(accountId);
    expect(summary.get(product.id)?.qtyMilli).toBe(qtyToMilli(90));

    const balances = await getPartnerBalances(accountId);
    expect(balances.find((b) => b.partnerId === customerId)?.receivableMilli).toBe(yuanToMilli(80));
  });

  it('库存不足时审核失败且库存保持不变', async () => {
    const product = await createProduct(accountId, productInput({ name: '螺丝', categoryId, warehouseId }), operator.id, operator.displayName);
    await createOpeningStockDocument({
      accountId, date: '2026-12-28', warehouseId, operatorId: operator.id, operatorName: operator.displayName,
      items: [{ productId: product.id, qtyMilli: qtyToMilli(5), priceMilli: yuanToMilli(2) }],
    });
    const doc = await createDocument({
      accountId, type: 'sales', date: '2026-12-28', warehouseId, partnerId: customerId,
      operatorId: operator.id, operatorName: operator.displayName,
      items: [{ productId: product.id, qtyMilli: qtyToMilli(50), priceMilli: yuanToMilli(3) }],
    });
    await expect(approveDocument(doc.id, operator)).rejects.toThrow('库存不足');
    const summary = await getStockSummary(accountId);
    expect(summary.get(product.id)?.qtyMilli).toBe(qtyToMilli(5));
  });

  it('赠品零价但照常结转成本', async () => {
    const product = await createProduct(accountId, productInput({
      name: '赠品样机', categoryId, warehouseId, costPriceMilli: yuanToMilli(4), salePriceMilli: yuanToMilli(6),
    }), operator.id, operator.displayName);
    await createOpeningStockDocument({
      accountId, date: '2026-12-28', warehouseId, operatorId: operator.id, operatorName: operator.displayName,
      items: [{ productId: product.id, qtyMilli: qtyToMilli(10), priceMilli: yuanToMilli(4) }],
    });
    const doc = await createDocument({
      accountId, type: 'sales', date: '2026-12-28', warehouseId, partnerId: customerId,
      operatorId: operator.id, operatorName: operator.displayName,
      items: [{ productId: product.id, qtyMilli: qtyToMilli(2), priceMilli: yuanToMilli(6), isGift: true }],
    });
    expect(doc.totalAmountMilli).toBe(0);
    const approved = await approveDocument(doc.id, operator);
    expect(approved.totalCostMilli).toBe(yuanToMilli(8));
    const summary = await getStockSummary(accountId);
    expect(summary.get(product.id)?.qtyMilli).toBe(qtyToMilli(8));
  });

  it('材料套件按 BOM 展开扣减子件库存', async () => {
    const child = await createProduct(accountId, productInput({ name: '套件子件', categoryId, warehouseId }), operator.id, operator.displayName);
    const kit = await createProduct(accountId, productInput({ name: '整套套装', categoryId, warehouseId, salePriceMilli: yuanToMilli(100) }), operator.id, operator.displayName);
    await saveKit(accountId, kit.id, [{ componentProductId: child.id, qtyMilli: qtyToMilli(2) }], operator.id, operator.displayName);
    await createOpeningStockDocument({
      accountId, date: '2026-12-28', warehouseId, operatorId: operator.id, operatorName: operator.displayName,
      items: [{ productId: child.id, qtyMilli: qtyToMilli(20), priceMilli: yuanToMilli(10) }],
    });

    const doc = await createDocument({
      accountId, type: 'sales', date: '2026-12-28', warehouseId, partnerId: customerId,
      operatorId: operator.id, operatorName: operator.displayName,
      items: [{ productId: kit.id, qtyMilli: qtyToMilli(1), priceMilli: yuanToMilli(100) }],
    });
    const items = await listDocumentItems(doc.id);
    expect(items.find((i) => i.isKitComponent)?.qtyMilli).toBe(qtyToMilli(2));
    await approveDocument(doc.id, operator);
    const summary = await getStockSummary(accountId);
    expect(summary.get(child.id)?.qtyMilli).toBe(qtyToMilli(18));
    // 套件本身不占库存
    expect(summary.get(kit.id)?.qtyMilli ?? 0).toBe(0);
  });

  it('作废已过账单据后库存与应收完全回滚', async () => {
    const product = await createProduct(accountId, productInput({
      name: '可撤销商品', categoryId, warehouseId, costPriceMilli: yuanToMilli(5), salePriceMilli: yuanToMilli(9),
    }), operator.id, operator.displayName);
    await createOpeningStockDocument({
      accountId, date: '2026-12-28', warehouseId, operatorId: operator.id, operatorName: operator.displayName,
      items: [{ productId: product.id, qtyMilli: qtyToMilli(30), priceMilli: yuanToMilli(5) }],
    });
    const doc = await createDocument({
      accountId, type: 'sales', date: '2026-12-28', warehouseId, partnerId: customerId,
      operatorId: operator.id, operatorName: operator.displayName,
      items: [{ productId: product.id, qtyMilli: qtyToMilli(10), priceMilli: yuanToMilli(9) }],
    });
    await approveDocument(doc.id, operator);
    await voidDocument(doc.id, operator);

    const summary = await getStockSummary(accountId);
    expect(summary.get(product.id)?.qtyMilli).toBe(qtyToMilli(30));
    const balances = await getPartnerBalances(accountId);
    expect(balances.find((b) => b.partnerId === customerId)?.receivableMilli).toBe(0);
    const saved = await db.documents.get(doc.id);
    expect(saved?.status).toBe('void');
  });

  it('采购入库生成应付，退货需关联原单且校验可退量', async () => {
    const supplier = await createPartner(accountId, 'supplier', '测试供货商', operator.id, operator.displayName);
    const product = await createProduct(accountId, productInput({ name: '原材料', categoryId, warehouseId }), operator.id, operator.displayName);
    const purchase = await createDocument({
      accountId, type: 'purchase_in', date: '2026-12-28', warehouseId, partnerId: supplier.id,
      operatorId: operator.id, operatorName: operator.displayName,
      items: [{ productId: product.id, qtyMilli: qtyToMilli(100), priceMilli: yuanToMilli(3) }],
    });
    expect(purchase.status).toBe('approved');
    let balances = await getPartnerBalances(accountId);
    expect(balances.find((b) => b.partnerId === supplier.id)?.payableMilli).toBe(yuanToMilli(300));

    const returnDoc = await createDocument({
      accountId, type: 'purchase_return', date: '2026-12-29', warehouseId, partnerId: supplier.id,
      operatorId: operator.id, operatorName: operator.displayName, sourceDocId: purchase.id,
      items: [{ productId: product.id, qtyMilli: qtyToMilli(10), priceMilli: yuanToMilli(3) }],
    });
    balances = await getPartnerBalances(accountId);
    expect(balances.find((b) => b.partnerId === supplier.id)?.payableMilli).toBe(yuanToMilli(270));

    await expect(createDocument({
      accountId, type: 'purchase_return', date: '2026-12-29', warehouseId, partnerId: supplier.id,
      operatorId: operator.id, operatorName: operator.displayName, sourceDocId: purchase.id,
      items: [{ productId: product.id, qtyMilli: qtyToMilli(500), priceMilli: yuanToMilli(3) }],
    })).rejects.toThrow('超出可退数量');
    expect(returnDoc.status).toBe('approved');
  });
});
