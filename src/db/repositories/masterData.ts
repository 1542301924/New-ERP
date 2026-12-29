import { db, newId, nowIso } from '../database';
import { formatDocumentNo, formatProductCode, documentSequenceKey, productSequenceKey } from '../numbering';
import { multiplyMilliYuan } from '../money';
import { postInbound } from '../inventory';
import { recordCreate, recordUpdate } from '../../sync/capture';
import type {
  AccountSet,
  AuditLog,
  Category,
  Department,
  MilliQty,
  MilliYuan,
  Operator,
  Partner,
  PartnerKind,
  Product,
  Role,
  StockBatch,
  StockDocument,
  StockDocumentItem,
} from '../types';

export type ProductInput = Omit<Product, 'id' | 'accountId' | 'createdAt' | 'updatedAt' | 'code' | 'isKit'> & { code?: string; isKit?: boolean };

export interface OpeningStockItemInput {
  productId: string;
  qtyMilli: MilliQty;
  priceMilli: MilliYuan;
  batchNo?: string;
  shelf?: string;
  remark?: string;
}

export interface OpeningStockInput {
  accountId: string;
  date: string;
  warehouseId: string;
  operatorId: string;
  operatorName: string;
  remark?: string;
  items: OpeningStockItemInput[];
}

export interface StockSummary {
  productId: string;
  qtyMilli: MilliQty;
  valueMilli: MilliYuan;
}

async function writeAuditLog(
  table: typeof db.auditLogs,
  accountId: string,
  operatorId: string,
  operatorName: string,
  action: string,
  targetType: string,
  targetId: string,
  detail: string,
): Promise<void> {
  const ts = nowIso();
  const log: AuditLog = {
    id: newId(), accountId, operatorId, operatorName, action, targetType, targetId, detail, ip: '本机',
    createdAt: ts, updatedAt: ts,
  };
  await table.put(log);
}

export async function listByAccount<T extends { accountId: string }>(
  table: { toArray(): Promise<T[]> },
  accountId: string,
): Promise<T[]> {
  const all = await table.toArray();
  return all.filter((row) => row.accountId === accountId);
}

export async function createProduct(
  accountId: string,
  input: ProductInput,
  operatorId: string,
  operatorName: string,
): Promise<Product> {
  const category = await db.categories.get(input.categoryId);
  if (!category || category.accountId !== accountId) throw new Error('请选择有效的商品类别');
  if (!input.name.trim()) throw new Error('商品名称不能为空');
  if (!category.codePrefix.trim()) throw new Error(`类别「${category.name}」未设置编号前缀`);

  return db.transaction('rw', [db.products, db.sequences, db.auditLogs, db.syncChanges, db.syncMeta], async () => {
    const ts = nowIso();
    const seq = await db.sequences.get(productSequenceKey(accountId, category.codePrefix));
    if (input.code && input.code.trim()) {
      const duplicate = await db.products.where('[accountId+code]').equals([accountId, input.code.trim()]).first();
      if (duplicate) throw new Error(`商品编号「${input.code.trim()}」已存在`);
    }
    const code = input.code?.trim() || formatProductCode(category.codePrefix, (seq?.current ?? 0) + 1);
    if (!input.code?.trim()) {
      await db.sequences.put({
        key: productSequenceKey(accountId, category.codePrefix),
        current: (seq?.current ?? 0) + 1,
        updatedAt: ts,
      });
    }
    const product: Product = {
      ...input,
      id: newId(),
      accountId,
      code,
      name: input.name.trim(),
      isKit: input.isKit ?? false,
      createdAt: ts,
      updatedAt: ts,
    };
    await db.products.put(product);
    await recordCreate(accountId, 'products', product.id, product as unknown as Record<string, unknown>);
    await writeAuditLog(db.auditLogs, accountId, operatorId, operatorName, '新增商品', '商品', product.id, `${code} ${product.name}`,);
    return product;
  });
}

export async function updateProduct(product: Product, operatorId: string, operatorName: string): Promise<Product> {
  if (!product.name.trim()) throw new Error('商品名称不能为空');
  const updated: Product = { ...product, name: product.name.trim(), updatedAt: nowIso() };
  await db.transaction('rw', [db.products, db.auditLogs, db.syncChanges, db.syncMeta], async () => {
    await db.products.put(updated);
    await recordUpdate(product.accountId, 'products', updated.id, { name: updated.name, salePriceMilli: updated.salePriceMilli, costPriceMilli: updated.costPriceMilli, spec: updated.spec, unit: updated.unit, barcode: updated.barcode, shelf: updated.shelf, disabled: updated.disabled, minStockMilli: updated.minStockMilli, batchEnabled: updated.batchEnabled, defaultBatchNo: updated.defaultBatchNo, productionDate: updated.productionDate, expiryDate: updated.expiryDate, costMethod: updated.costMethod, imageDataUrl: updated.imageDataUrl, color: updated.color, productPartsNo: updated.productPartsNo, warehouseId: updated.warehouseId, categoryId: updated.categoryId });
    await writeAuditLog(db.auditLogs, product.accountId, operatorId, operatorName, '修改商品', '商品', product.id, `${updated.code} ${updated.name}`);
  });
  return updated;
}

export async function setProductDisabled(id: string, disabled: boolean, operatorId: string, operatorName: string): Promise<void> {
  const existing = await db.products.get(id);
  if (!existing) throw new Error('商品不存在');
  await db.transaction('rw', [db.products, db.auditLogs, db.syncChanges, db.syncMeta], async () => {
    await db.products.update(id, { disabled, updatedAt: nowIso() });
    await recordUpdate(existing.accountId, 'products', id, { disabled });
    await writeAuditLog(db.auditLogs, existing.accountId, operatorId, operatorName, disabled ? '禁用商品' : '启用商品', '商品', id, existing.code);
  });
}

export async function findProductByBarcode(accountId: string, barcode: string): Promise<Product | undefined> {
  const clean = barcode.trim();
  if (!clean) return undefined;
  const rows = await listByAccount<Product>(db.products, accountId);
  return rows.find((p) => p.barcode === clean && !p.disabled);
}

export async function createCategory(
  accountId: string,
  name: string,
  codePrefix: string,
  parentId: string | null,
  operatorId: string,
  operatorName: string,
): Promise<Category> {
  if (!name.trim()) throw new Error('类别名称不能为空');
  if (!/^[A-Z0-9\u4e00-\u9fa5]+$/.test(codePrefix.trim())) throw new Error('编号前缀只能包含字母、数字或汉字');
  return db.transaction('rw', [db.categories, db.auditLogs, db.syncChanges, db.syncMeta], async () => {
    const ts = nowIso();
    const category: Category = {
      id: newId(), accountId, parentId, name: name.trim(), codePrefix: codePrefix.trim().toUpperCase(),
      enabled: true, sortOrder: (await db.categories.where('accountId').equals(accountId).count()) + 1,
      createdAt: ts, updatedAt: ts,
    };
    await db.categories.put(category);
    await recordCreate(accountId, 'categories', category.id, category as unknown as Record<string, unknown>);
    await writeAuditLog(db.auditLogs, accountId, operatorId, operatorName, '新增类别', '商品类别', category.id, `${category.name}(${category.codePrefix})`);
    return category;
  });
}

export async function createPartner(
  accountId: string,
  kind: PartnerKind,
  name: string,
  operatorId: string,
  operatorName: string,
  extra: Partial<Partner> = {},
): Promise<Partner> {
  if (!name.trim()) throw new Error('单位名称不能为空');
  return db.transaction('rw', [db.partners, db.auditLogs, db.syncChanges, db.syncMeta], async () => {
    const ts = nowIso();
    const partner: Partner = {
      id: newId(), accountId, kind, name: name.trim(), contact: '', phone: '', taxNo: '', bankName: '',
      bankAccount: '', province: '', city: '', district: '', address: '', paymentTermsDays: 0,
      openingReceivableMilli: 0, openingPayableMilli: 0, remark: '', enabled: true,
      createdAt: ts, updatedAt: ts, ...extra,
    };
    await db.partners.put(partner);
    await recordCreate(accountId, 'partners', partner.id, partner as unknown as Record<string, unknown>);
    await writeAuditLog(db.auditLogs, accountId, operatorId, operatorName, '新增往来单位', kind === 'supplier' ? '供货商' : '客户', partner.id, partner.name);
    return partner;
  });
}

export async function createDepartment(accountId: string, name: string, operatorId: string, operatorName: string): Promise<Department> {
  if (!name.trim()) throw new Error('部门名称不能为空');
  return db.transaction('rw', [db.departments, db.auditLogs, db.syncChanges, db.syncMeta], async () => {
    const ts = nowIso();
    const count = await db.departments.where('accountId').equals(accountId).count();
    const dept: Department = {
      id: newId(), accountId, code: `BM${String(count + 1).padStart(2, '0')}`, name: name.trim(),
      manager: '', remark: '', enabled: true, createdAt: ts, updatedAt: ts,
    };
    await db.departments.put(dept);
    await recordCreate(accountId, 'departments', dept.id, dept as unknown as Record<string, unknown>);
    await writeAuditLog(db.auditLogs, accountId, operatorId, operatorName, '新增部门', '部门', dept.id, dept.name);
    return dept;
  });
}

export async function createRole(role: Role, operatorId: string, operatorName: string): Promise<Role> {
  if (!role.name.trim()) throw new Error('角色名称不能为空');
  return db.transaction('rw', [db.roles, db.auditLogs], async () => {
    const ts = nowIso();
    const saved: Role = { ...role, id: role.id || newId(), name: role.name.trim(), createdAt: ts, updatedAt: ts };
    await db.roles.put(saved);
    await writeAuditLog(db.auditLogs, role.accountId, operatorId, operatorName, '保存角色', '角色', saved.id, saved.name);
    return saved;
  });
}

export async function createOperator(
  operator: Omit<Operator, 'id' | 'createdAt' | 'updatedAt' | 'lastLoginAt'>,
  operatorId: string,
  operatorName: string,
): Promise<Operator> {
  if (!operator.username.trim()) throw new Error('登录名不能为空');
  return db.transaction('rw', [db.operators, db.auditLogs], async () => {
    const ts = nowIso();
    const saved: Operator = {
      ...operator, id: newId(), username: operator.username.trim(), lastLoginAt: '', createdAt: ts, updatedAt: ts,
    };
    await db.operators.put(saved);
    await writeAuditLog(db.auditLogs, operator.accountId, operatorId, operatorName, '新增操作员', '操作员', saved.id, saved.username);
    return saved;
  });
}

export async function updateAccountSet(account: AccountSet): Promise<void> {
  await db.transaction('rw', [db.accountSets, db.syncChanges, db.syncMeta], async () => {
    const updated = { ...account, updatedAt: nowIso() };
    await db.accountSets.put(updated);
    await recordUpdate(account.accountId, 'accountSets', account.id, {
      name: updated.name, companyName: updated.companyName, companyAddress: updated.companyAddress,
      companyPhone: updated.companyPhone, printTemplateEditable: updated.printTemplateEditable,
    });
  });
}

/**
 * 期初入库单建账：单据 remark 含「期初」，同时写入批次与流水，
 * 保证「期初 + 入库 − 出库 = 结存」闭环口径（Q6.4）。
 */
export async function createOpeningStockDocument(input: OpeningStockInput): Promise<StockDocument> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new Error('期初日期格式应为 YYYY-MM-DD');
  if (input.items.length === 0) throw new Error('期初入库单至少需要一条商品明细');
  const warehouse = await db.warehouses.get(input.warehouseId);
  if (!warehouse || warehouse.accountId !== input.accountId) throw new Error('请选择有效仓库');
  for (const item of input.items) {
    if (item.qtyMilli < 0) throw new Error('期初数量不能为负数');
    const product = await db.products.get(item.productId);
    if (!product || product.accountId !== input.accountId) throw new Error('期初明细包含无效商品');
  }

  return db.transaction(
    'rw',
    [db.documents, db.documentItems, db.stockBatches, db.stockFlows, db.sequences, db.auditLogs, db.syncChanges, db.syncMeta, db.products],
    async () => {
      const ts = nowIso();
      const seq = await db.sequences.get(documentSequenceKey(input.accountId, 'purchase_in', input.date));
      const next = (seq?.current ?? 0) + 1;
      await db.sequences.put({ key: documentSequenceKey(input.accountId, 'purchase_in', input.date), current: next, updatedAt: ts });
      const no = formatDocumentNo('purchase_in', input.date, next);
      const docId = newId();
      const remark = input.remark?.trim() ? input.remark.trim() : '期初建账';
      const finalRemark = remark.includes('期初') ? remark : `期初建账：${remark}`;
      let totalQtyMilli = 0;
      let totalAmountMilli = 0;
      const doc: StockDocument = {
        id: docId, accountId: input.accountId, type: 'purchase_in', no, date: input.date,
        status: 'approved', warehouseId: input.warehouseId, partnerId: '', departmentId: '',
        operatorName: input.operatorName, auditorName: '', auditedAt: ts,
        receivedAmountMilli: 0, remark: finalRemark, isOpening: true,
        totalQtyMilli: 0, totalAmountMilli: 0, totalCostMilli: 0,
        sourceDocId: '', returnedQtyMilli: 0, createdAt: ts, updatedAt: ts,
      };
      await db.documents.put(doc);

      const defaultBatch = input.date.replace(/-/g, '');
      for (const item of input.items) {
        const product = await db.products.get(item.productId);
        if (!product) throw new Error('商品不存在');
        const batchNo = item.batchNo?.trim() || (product.batchEnabled ? product.defaultBatchNo || defaultBatch : defaultBatch);
        const amountMilli = multiplyMilliYuan(item.priceMilli, item.qtyMilli);
        const line: StockDocumentItem = {
          id: newId(), documentId: docId, productId: product.id, productCode: product.code,
          productName: product.name, spec: product.spec, unit: product.unit, batchNo,
          qtyMilli: item.qtyMilli, priceMilli: item.priceMilli, amountMilli,
          costPriceMilli: item.priceMilli, isGift: false, isKitComponent: false, kitParentId: '',
          shelf: item.shelf ?? product.shelf, remark: item.remark ?? '',
        };
        await db.documentItems.put(line);
        totalQtyMilli += item.qtyMilli;
        totalAmountMilli += amountMilli;

        await postInbound({
          accountId: input.accountId, warehouseId: input.warehouseId, productId: product.id,
          batchNo, qtyMilli: item.qtyMilli, priceMilli: item.priceMilli, date: input.date,
          method: product.costMethod, docType: 'purchase_in', docId, docNo: no,
          remark: finalRemark, isOpening: true,
        });
      }
      await db.documents.update(docId, { totalQtyMilli, totalAmountMilli, totalCostMilli: totalAmountMilli });
      await writeAuditLog(db.auditLogs, input.accountId, input.operatorId, input.operatorName, '期初入库建账', '单据', docId, no);
      return { ...doc, totalQtyMilli, totalAmountMilli, totalCostMilli: totalAmountMilli };
    },
  );
}

/** 按商品 + 仓库汇总当前结存（批次求和） */
export async function getStockSummary(accountId: string, warehouseId?: string): Promise<Map<string, StockSummary>> {
  const batches = (await listByAccount<StockBatch>(db.stockBatches, accountId))
    .filter((b) => !warehouseId || b.warehouseId === warehouseId);
  const result = new Map<string, StockSummary>();
  for (const b of batches) {
    const current = result.get(b.productId) ?? { productId: b.productId, qtyMilli: 0, valueMilli: 0 };
    current.qtyMilli += b.qtyMilli;
    current.valueMilli += multiplyMilliYuan(b.costPriceMilli, b.qtyMilli);
    result.set(b.productId, current);
  }
  return result;
}
