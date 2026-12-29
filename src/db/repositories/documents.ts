import { db, newId, nowIso } from '../database';
import { recordCreate, recordUpdate } from '../../sync/capture';
import { documentSequenceKey, formatDocumentNo } from '../numbering';
import { multiplyMilliYuan } from '../money';
import { postInbound, postOutbound, reverseDocumentStock } from '../inventory';
import type {
  DocumentType,
  KitComponent,
  LedgerEntry,
  LedgerType,
  MilliQty,
  MilliYuan,
  Operator,
  Partner,
  StockDocument,
  StockDocumentItem,
} from '../types';

export interface DocumentConfig {
  type: DocumentType;
  title: string;
  /** 库存方向：in=入库增加库存，out=出库减少库存 */
  direction: 'in' | 'out';
  partnerKind: 'supplier' | 'customer' | 'none';
  partnerLabel: string;
  requireDepartment: boolean;
  /** 保存后是否进入待审核（销售单与顾客退货单启用审核流，Q1.7-B） */
  requireAudit: boolean;
  allowGift: boolean;
  allowKit: boolean;
  priceSource: 'sale' | 'cost';
  /** 是否产生往来帐款 */
  ledger: 'receivable' | 'payable' | 'none';
}

export const DOCUMENT_CONFIG: Record<DocumentType, DocumentConfig> = {
  purchase_in: {
    type: 'purchase_in', title: '采购入库单', direction: 'in', partnerKind: 'supplier', partnerLabel: '供货商',
    requireDepartment: false, requireAudit: false, allowGift: false, allowKit: false, priceSource: 'cost', ledger: 'payable',
  },
  purchase_return: {
    type: 'purchase_return', title: '采购退货单', direction: 'in', partnerKind: 'supplier', partnerLabel: '供货商',
    requireDepartment: false, requireAudit: false, allowGift: false, allowKit: false, priceSource: 'cost', ledger: 'payable',
  },
  production_in: {
    type: 'production_in', title: '生产入库单', direction: 'in', partnerKind: 'none', partnerLabel: '',
    requireDepartment: false, requireAudit: false, allowGift: false, allowKit: false, priceSource: 'cost', ledger: 'none',
  },
  defect_rework: {
    type: 'defect_rework', title: '次品返工单', direction: 'in', partnerKind: 'none', partnerLabel: '',
    requireDepartment: false, requireAudit: false, allowGift: false, allowKit: false, priceSource: 'cost', ledger: 'none',
  },
  sales: {
    type: 'sales', title: '商品销售单', direction: 'out', partnerKind: 'customer', partnerLabel: '客户',
    requireDepartment: false, requireAudit: true, allowGift: true, allowKit: true, priceSource: 'sale', ledger: 'receivable',
  },
  customer_return: {
    type: 'customer_return', title: '顾客退货单', direction: 'in', partnerKind: 'customer', partnerLabel: '客户',
    requireDepartment: false, requireAudit: true, allowGift: false, allowKit: false, priceSource: 'sale', ledger: 'receivable',
  },
  dept_issue: {
    type: 'dept_issue', title: '部门领用单', direction: 'out', partnerKind: 'none', partnerLabel: '',
    requireDepartment: true, requireAudit: false, allowGift: false, allowKit: false, priceSource: 'cost', ledger: 'none',
  },
  dept_return: {
    type: 'dept_return', title: '部门退回单', direction: 'in', partnerKind: 'none', partnerLabel: '',
    requireDepartment: true, requireAudit: false, allowGift: false, allowKit: false, priceSource: 'cost', ledger: 'none',
  },
  stocktake_surplus: {
    type: 'stocktake_surplus', title: '库存盘盈单', direction: 'in', partnerKind: 'none', partnerLabel: '',
    requireDepartment: false, requireAudit: false, allowGift: false, allowKit: false, priceSource: 'cost', ledger: 'none',
  },
  stocktake_loss: {
    type: 'stocktake_loss', title: '库存盘亏单', direction: 'out', partnerKind: 'none', partnerLabel: '',
    requireDepartment: false, requireAudit: false, allowGift: false, allowKit: false, priceSource: 'cost', ledger: 'none',
  },
  receipt: {
    type: 'receipt', title: '收款单', direction: 'out', partnerKind: 'customer', partnerLabel: '客户',
    requireDepartment: false, requireAudit: false, allowGift: false, allowKit: false, priceSource: 'sale', ledger: 'receivable',
  },
  payment: {
    type: 'payment', title: '付款单', direction: 'out', partnerKind: 'supplier', partnerLabel: '供货商',
    requireDepartment: false, requireAudit: false, allowGift: false, allowKit: false, priceSource: 'cost', ledger: 'payable',
  },
};

export const SALES_TYPES: DocumentType[] = ['sales'];
export const INBOUND_TYPES: DocumentType[] = [
  'purchase_in', 'purchase_return', 'production_in', 'defect_rework', 'customer_return', 'dept_return', 'stocktake_surplus',
];
export const OUTBOUND_TYPES: DocumentType[] = ['sales', 'dept_issue', 'stocktake_loss'];

export interface DocumentItemInput {
  productId: string;
  qtyMilli: MilliQty;
  /** 销售/采购单价（赠品强制为 0） */
  priceMilli: MilliYuan;
  batchNo?: string;
  shelf?: string;
  remark?: string;
  isGift?: boolean;
  /** 套件行：套件数量，用于按 BOM 展开子件 */
  kitQty?: MilliQty;
}

export interface CreateDocumentInput {
  accountId: string;
  type: DocumentType;
  date: string;
  warehouseId: string;
  partnerId?: string;
  departmentId?: string;
  operatorId: string;
  operatorName: string;
  remark?: string;
  receivedAmountMilli?: MilliYuan;
  sourceDocId?: string;
  items: DocumentItemInput[];
}

async function writeAudit(
  accountId: string, operatorId: string, operatorName: string,
  action: string, targetType: string, targetId: string, detail: string,
): Promise<void> {
  const ts = nowIso();
  await db.auditLogs.put({
    id: newId(), accountId, operatorId, operatorName, action, targetType, targetId, detail,
    ip: '本机', createdAt: ts, updatedAt: ts,
  });
}

/** 取套件 BOM 明细 */
export async function listKitComponents(accountId: string, kitProductId: string): Promise<KitComponent[]> {
  return db.kitComponents
    .where('[accountId+kitProductId]')
    .equals([accountId, kitProductId])
    .toArray();
}

/** 退货可退量校验：原单数量 − 已退数量（按商品维度） */
export async function getReturnableQty(
  accountId: string,
  sourceDocId: string,
  productId: string,
): Promise<MilliQty> {
  const source = await db.documents.get(sourceDocId);
  if (!source || source.accountId !== accountId) throw new Error('原单据不存在');
  const sourceItems = await db.documentItems.where('documentId').equals(sourceDocId).toArray();
  const originQty = sourceItems
    .filter((i) => i.productId === productId && !i.isKitComponent)
    .reduce((sum, i) => sum + i.qtyMilli, 0);
  const returnedDocs = await db.documents
    .where('accountId').equals(accountId)
    .filter((d) => d.sourceDocId === sourceDocId && d.status === 'approved')
    .toArray();
  let returnedQty = 0;
  for (const doc of returnedDocs) {
    const items = await db.documentItems.where('documentId').equals(doc.id).toArray();
    returnedQty += items.filter((i) => i.productId === productId).reduce((sum, i) => sum + i.qtyMilli, 0);
  }
  return originQty - returnedQty;
}

/** 过账：写入库存与往来帐款（审核通过或直接生效时调用） */
async function postDocument(doc: StockDocument, items: StockDocumentItem[], config: DocumentConfig): Promise<number> {
  let totalCostMilli = 0;
  for (const item of items) {
    const product = await db.products.get(item.productId);
    if (!product) throw new Error('商品不存在');
    if (product.isKit) continue; // 套件本体不占库存，按子件扣减（Q1.4-A）
    if (config.direction === 'out') {
      const result = await postOutbound({
        accountId: doc.accountId, warehouseId: doc.warehouseId, productId: item.productId,
        qtyMilli: item.qtyMilli, method: product.costMethod,
        docType: doc.type, docId: doc.id, docNo: doc.no, remark: doc.remark,
        batchNo: item.batchNo,
      });
      await db.documentItems.update(item.id, { costPriceMilli: result.allocations[0]?.costPriceMilli ?? 0 });
      totalCostMilli += result.costAmountMilli;
    } else {
      await postInbound({
        accountId: doc.accountId, warehouseId: doc.warehouseId, productId: item.productId,
        batchNo: item.batchNo, qtyMilli: item.qtyMilli, priceMilli: item.priceMilli,
        date: doc.date, method: product.costMethod,
        docType: doc.type, docId: doc.id, docNo: doc.no, remark: doc.remark,
      });
      await db.documentItems.update(item.id, { costPriceMilli: item.priceMilli });
      totalCostMilli += multiplyMilliYuan(item.priceMilli, item.qtyMilli);
    }
  }
  return totalCostMilli;
}

/** 写入往来帐款流水 */
async function writeLedger(
  doc: StockDocument, config: DocumentConfig, partner: Partner | undefined,
): Promise<void> {
  if (config.ledger === 'none' || !partner) return;
  const ts = nowIso();
  const amount = doc.totalAmountMilli;
  if (config.ledger === 'receivable') {
    if (doc.type === 'customer_return') {
      // 顾客退货：冲减客户应收
      const entry: LedgerEntry = {
        id: newId(), accountId: doc.accountId, partnerId: partner.id, type: 'sales_return',
        amountMilli: -doc.totalAmountMilli, docId: doc.id, docNo: doc.no, date: doc.date,
        remark: `${doc.no} 退货冲减应收`, createdAt: ts, updatedAt: ts,
      };
      await db.ledgerEntries.put(entry);
      await recordCreate(doc.accountId, 'ledgerEntries', entry.id, entry as unknown as Record<string, unknown>);
      return;
    }
    const received = doc.receivedAmountMilli;
    if (received > 0) {
      const entry: LedgerEntry = {
        id: newId(), accountId: doc.accountId, partnerId: partner.id, type: 'sales_receipt',
        amountMilli: -received, docId: doc.id, docNo: doc.no, date: doc.date,
        remark: `${doc.no} 收款`, createdAt: ts, updatedAt: ts,
      };
      await db.ledgerEntries.put(entry);
      await recordCreate(doc.accountId, 'ledgerEntries', entry.id, entry as unknown as Record<string, unknown>);
    }
    if (amount - received > 0) {
      const entry: LedgerEntry = {
        id: newId(), accountId: doc.accountId, partnerId: partner.id, type: 'sales_receivable',
        amountMilli: amount - received, docId: doc.id, docNo: doc.no, date: doc.date,
        remark: `${doc.no} 应收`, createdAt: ts, updatedAt: ts,
      };
      await db.ledgerEntries.put(entry);
      await recordCreate(doc.accountId, 'ledgerEntries', entry.id, entry as unknown as Record<string, unknown>);
    }
  } else {
    const type: LedgerType = doc.type === 'purchase_return' ? 'purchase_return' : 'purchase_payable';
    const entry: LedgerEntry = {
      id: newId(), accountId: doc.accountId, partnerId: partner.id, type,
      amountMilli: doc.type === 'purchase_return' ? -amount : amount,
      docId: doc.id, docNo: doc.no, date: doc.date,
      remark: `${doc.no} ${doc.type === 'purchase_return' ? '退货冲减应付' : '应付'}`, createdAt: ts, updatedAt: ts,
    };
    await db.ledgerEntries.put(entry);
    await recordCreate(doc.accountId, 'ledgerEntries', entry.id, entry as unknown as Record<string, unknown>);
  }
}

/** 创建单据：保存明细 → 过账（直接生效类型）→ 记往来帐款 */
export async function createDocument(input: CreateDocumentInput): Promise<StockDocument> {
  const config = DOCUMENT_CONFIG[input.type];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new Error('单据日期格式应为 YYYY-MM-DD');
  if (input.items.length === 0) throw new Error('单据至少需要一条商品明细');
  const warehouse = await db.warehouses.get(input.warehouseId);
  if (!warehouse || warehouse.accountId !== input.accountId) throw new Error('请选择有效仓库');
  if (config.partnerKind !== 'none' && !input.partnerId) throw new Error(`请选择${config.partnerLabel}`);
  if (config.requireDepartment && !input.departmentId) throw new Error('请选择领用/退回部门');

  return db.transaction(
    'rw',
    [db.documents, db.documentItems, db.stockBatches, db.stockFlows, db.sequences,
      db.auditLogs, db.syncChanges, db.syncMeta, db.ledgerEntries, db.kitComponents, db.products, db.partners],
    async () => {
      const ts = nowIso();
      const seqKey = documentSequenceKey(input.accountId, input.type, input.date);
      const seq = await db.sequences.get(seqKey);
      const next = (seq?.current ?? 0) + 1;
      await db.sequences.put({ key: seqKey, current: next, updatedAt: ts });
      const no = formatDocumentNo(input.type, input.date, next);
      const docId = newId();

      const items: StockDocumentItem[] = [];
      let totalQtyMilli = 0;
      let totalAmountMilli = 0;

      for (const line of input.items) {
        const product = await db.products.get(line.productId);
        if (!product || product.accountId !== input.accountId) throw new Error('明细包含无效商品');
        if (line.qtyMilli <= 0) throw new Error(`商品「${product.name}」数量必须大于 0`);
        const isGift = !!line.isGift && config.allowGift;
        const priceMilli = isGift ? 0 : Math.max(0, line.priceMilli);
        const amountMilli = multiplyMilliYuan(priceMilli, line.qtyMilli);
        const batchNo = line.batchNo?.trim() || product.defaultBatchNo || input.date.replace(/-/g, '');

        if (config.direction === 'out' && product.isKit) {
          // 材料套件：按 BOM 展开子件扣库存（Q1.4-A）
          const kitQty = line.kitQty ?? line.qtyMilli;
          const components = await listKitComponents(input.accountId, product.id);
          if (components.length === 0) throw new Error(`套件「${product.name}」未维护 BOM，无法出库`);
          items.push({
            id: newId(), documentId: docId, productId: product.id, productCode: product.code,
            productName: product.name, spec: product.spec, unit: product.unit, batchNo,
            qtyMilli: kitQty, priceMilli, amountMilli, costPriceMilli: 0, isGift,
            isKitComponent: false, kitParentId: '', shelf: line.shelf ?? product.shelf, remark: line.remark ?? '',
          });
          totalQtyMilli += kitQty;
          totalAmountMilli += amountMilli;
          for (const comp of components) {
            const child = await db.products.get(comp.componentProductId);
            if (!child) throw new Error('套件子件不存在');
            const childQty = Math.round(comp.qtyMilli * kitQty / 1000);
            if (childQty <= 0) continue;
            items.push({
              id: newId(), documentId: docId, productId: child.id, productCode: child.code,
              productName: `${child.name}（${product.name} 子件）`, spec: child.spec, unit: child.unit,
              batchNo: child.defaultBatchNo || batchNo, qtyMilli: childQty, priceMilli: 0, amountMilli: 0,
              costPriceMilli: 0, isGift, isKitComponent: true, kitParentId: product.id,
              shelf: line.shelf ?? child.shelf, remark: line.remark ?? '',
            });
          }
          continue;
        }

        if (config.direction === 'in' && (input.type === 'customer_return' || input.type === 'purchase_return')) {
          if (!input.sourceDocId) throw new Error('退货单必须关联原单据');
          const returnable = await getReturnableQty(input.accountId, input.sourceDocId, product.id);
          if (line.qtyMilli > returnable) {
            throw new Error(`商品「${product.name}」超出可退数量（可退 ${returnable / 1000}）`);
          }
        }

        items.push({
          id: newId(), documentId: docId, productId: product.id, productCode: product.code,
          productName: product.name, spec: product.spec, unit: product.unit, batchNo,
          qtyMilli: line.qtyMilli, priceMilli, amountMilli, costPriceMilli: 0, isGift,
          isKitComponent: false, kitParentId: '', shelf: line.shelf ?? product.shelf, remark: line.remark ?? '',
        });
        totalQtyMilli += line.qtyMilli;
        totalAmountMilli += amountMilli;
      }

      const doc: StockDocument = {
        id: docId, accountId: input.accountId, type: input.type, no, date: input.date,
        status: config.requireAudit ? 'pending_audit' : 'approved',
        warehouseId: input.warehouseId, partnerId: input.partnerId ?? '',
        departmentId: input.departmentId ?? '',
        operatorName: input.operatorName, auditorName: '', auditedAt: '',
        receivedAmountMilli: input.receivedAmountMilli ?? 0,
        remark: input.remark?.trim() ?? '', isOpening: false,
        totalQtyMilli, totalAmountMilli, totalCostMilli: 0,
        sourceDocId: input.sourceDocId ?? '', returnedQtyMilli: 0,
        createdAt: ts, updatedAt: ts,
      };

      if (config.requireAudit && doc.receivedAmountMilli > 0) {
        // 待审核期间不记帐，收款随审核一并入账
        doc.receivedAmountMilli = doc.receivedAmountMilli;
      }

      await db.documents.put(doc);
      await recordCreate(input.accountId, 'documents', doc.id, doc as unknown as Record<string, unknown>);
      for (const item of items) {
        await db.documentItems.put(item);
        await recordCreate(input.accountId, 'documentItems', item.id, item as unknown as Record<string, unknown>);
      }

      let totalCostMilli = 0;
      if (doc.status === 'approved') {
        totalCostMilli = await postDocument(doc, items, config);
        await db.documents.update(doc.id, { totalCostMilli, updatedAt: ts });
        await recordUpdate(input.accountId, 'documents', doc.id, { totalCostMilli });
        const partner = input.partnerId ? await db.partners.get(input.partnerId) : undefined;
        await writeLedger(doc, config, partner);
      }

      await writeAudit(
        input.accountId, input.operatorId, input.operatorName,
        config.requireAudit ? '暂存待审核单据' : '新增单据', '单据', docId, `${no} ${config.title}`,
      );
      return { ...doc, totalCostMilli };
    },
  );
}

/** 审核通过：过账并记账（销售单等审核流单据） */
export async function approveDocument(
  docId: string, operator: Operator,
): Promise<StockDocument> {
  const doc = await db.documents.get(docId);
  if (!doc) throw new Error('单据不存在');
  if (doc.status === 'approved') throw new Error('该单据已审核生效');
  if (doc.status !== 'pending_audit') throw new Error('该单据不在待审核状态');
  const config = DOCUMENT_CONFIG[doc.type];

  return db.transaction(
    'rw',
    [db.documents, db.documentItems, db.stockBatches, db.stockFlows, db.auditLogs, db.syncChanges, db.syncMeta, db.ledgerEntries, db.products, db.partners],
    async () => {
      const ts = nowIso();
      const items = await db.documentItems.where('documentId').equals(docId).toArray();
      const totalCostMilli = await postDocument(doc, items, config);
      await db.documents.update(docId, {
        status: 'approved', auditorName: operator.displayName, auditedAt: ts,
        totalCostMilli, updatedAt: ts,
      });
      await recordUpdate(doc.accountId, 'documents', docId, {
        status: 'approved', auditorName: operator.displayName, auditedAt: ts, totalCostMilli,
      });
      const partner = doc.partnerId ? await db.partners.get(doc.partnerId) : undefined;
      await writeLedger({ ...doc, totalCostMilli }, config, partner);
      await writeAudit(doc.accountId, operator.id, operator.displayName, '审核通过', '单据', docId, doc.no);
      return { ...doc, status: 'approved', totalCostMilli, auditorName: operator.displayName, auditedAt: ts };
    },
  );
}

/** 作废单据：已过账的完全回滚库存与帐款 */
export async function voidDocument(docId: string, operator: Operator): Promise<StockDocument> {
  const doc = await db.documents.get(docId);
  if (!doc) throw new Error('单据不存在');
  if (doc.status === 'void') throw new Error('该单据已作废');

  return db.transaction(
    'rw',
    [db.documents, db.documentItems, db.stockBatches, db.stockFlows, db.auditLogs, db.syncChanges, db.syncMeta, db.ledgerEntries, db.products, db.partners],
    async () => {
      const ts = nowIso();
      if (doc.status === 'approved') {
        await reverseDocumentStock(docId);
        await db.ledgerEntries.where('docId').equals(docId).delete();
      }
      await db.documents.update(docId, { status: 'void', updatedAt: ts });
      await recordUpdate(doc.accountId, 'documents', docId, { status: 'void' });
      await writeAudit(doc.accountId, operator.id, operator.displayName, '作废单据', '单据', docId, doc.no);
      return { ...doc, status: 'void', updatedAt: ts };
    },
  );
}

/** 单据查询 */
export async function listDocuments(
  accountId: string,
  filter?: { type?: DocumentType; status?: StockDocument['status']; keyword?: string },
): Promise<StockDocument[]> {
  const rows = await db.documents.where('accountId').equals(accountId).toArray();
  const keyword = filter?.keyword?.trim().toLowerCase();
  return rows
    .filter((d) => (filter?.type ? d.type === filter.type : true))
    .filter((d) => (filter?.status ? d.status === filter.status : true))
    .filter((d) => (keyword ? d.no.toLowerCase().includes(keyword) : true))
    .sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no));
}

/** 取单据明细 */
export async function listDocumentItems(docId: string): Promise<StockDocumentItem[]> {
  return db.documentItems.where('documentId').equals(docId).toArray();
}

/** 单据成本与毛利（发货成本、销售毛利报表口径） */
export async function listDocumentsWithCost(
  accountId: string, filter?: { type?: DocumentType; status?: StockDocument['status'] },
): Promise<Array<StockDocument & { costMilli: MilliYuan; grossMilli: MilliYuan }>> {
  const docs = await listDocuments(accountId, filter);
  const result = [];
  for (const doc of docs) {
    const items = await listDocumentItems(doc.id);
    const costMilli = items.reduce((sum, i) => sum + multiplyMilliYuan(i.costPriceMilli, i.qtyMilli), 0);
    result.push({ ...doc, costMilli, grossMilli: doc.totalAmountMilli - costMilli });
  }
  return result;
}
