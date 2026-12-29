import Dexie, { type Table } from 'dexie';
import type {
  AccountSet,
  AuditLog,
  Category,
  Department,
  KitComponent,
  LedgerEntry,
  Operator,
  Partner,
  PrintTemplate,
  Product,
  Role,
  Sequence,
  StockBatch,
  StockDocument,
  StockDocumentItem,
  StockFlow,
  Warehouse,
} from './types';
import type { SyncChange } from '../sync/types';
import type { BackupRecord } from '../backup/backupService';

/** 同步状态记录 */
export interface SyncStateRow {
  id: string;
  accountId: string;
  peerId: string;
  peerAddress: string;
  pushedVersion: number;
  pulledVersion: number;
  lastSyncAt: string;
  lastResult: string;
  enabled: boolean;
  autoSync: boolean;
}

/** 本地字段级版本号记录：id = `${表名}:${记录id}` */
export interface SyncMetaRow {
  id: string;
  table: string;
  entityId: string;
  accountId: string;
  /** 字段级版本号 */
  fieldVersions: Record<string, number>;
  /** 整行版本号 */
  version: number;
  deleted: boolean;
  updatedAt: string;
}

export class ERPDatabase extends Dexie {
  accountSets!: Table<AccountSet, string>;
  warehouses!: Table<Warehouse, string>;
  categories!: Table<Category, string>;
  products!: Table<Product, string>;
  partners!: Table<Partner, string>;
  departments!: Table<Department, string>;
  roles!: Table<Role, string>;
  operators!: Table<Operator, string>;
  sequences!: Table<Sequence, string>;
  auditLogs!: Table<AuditLog, string>;
  documents!: Table<StockDocument, string>;
  documentItems!: Table<StockDocumentItem, string>;
  stockBatches!: Table<StockBatch, string>;
  stockFlows!: Table<StockFlow, string>;
  kitComponents!: Table<KitComponent, string>;
  ledgerEntries!: Table<LedgerEntry, string>;
  printTemplates!: Table<PrintTemplate, string>;
  /** M4：同步变更队列 */
  syncChanges!: Table<SyncChange, string>;
  /** M4：本地字段级版本号 */
  syncMeta!: Table<SyncMetaRow, string>;
  /** M4：同步状态 */
  syncStates!: Table<SyncStateRow, string>;
  /** M4：本地备份记录 */
  backups!: Table<BackupRecord, string>;

  constructor(name = 'ERPInventoryDB') {
    super(name);
    this.version(1).stores({
      accountSets: 'id, name, isDefault, enabled',
      warehouses: 'id, accountId, code, name, enabled',
      categories: 'id, accountId, parentId, name, codePrefix, enabled',
      products: 'id, accountId, code, name, categoryId, warehouseId, barcode, disabled, [accountId+code]',
      partners: 'id, accountId, kind, name, enabled, [accountId+kind]',
      departments: 'id, accountId, code, name, enabled',
      roles: 'id, accountId, name, enabled',
      operators: 'id, accountId, username, roleId, enabled, [accountId+username]',
      sequences: 'key, current',
      auditLogs: 'id, accountId, operatorId, action, targetType, targetId, createdAt',
      documents: 'id, accountId, type, no, date, status, warehouseId, [accountId+no]',
      documentItems: 'id, documentId, productId, [documentId+productId]',
      stockBatches: 'id, accountId, warehouseId, productId, batchNo, inboundDate, [accountId+productId+warehouseId]',
      stockFlows: 'id, accountId, warehouseId, productId, docId, docType, createdAt',
    });

    /** M2：单据汇总字段、批次成本回滚、套件 BOM 与往来帐款流水 */
    this.version(2).stores({
      kitComponents: 'id, accountId, kitProductId, componentProductId, [accountId+kitProductId]',
      ledgerEntries: 'id, accountId, partnerId, type, docId, date, [accountId+partnerId]',
      stockFlows: 'id, accountId, warehouseId, productId, docId, docType, batchId, createdAt',
      documents: 'id, accountId, type, no, date, status, warehouseId, sourceDocId, [accountId+no]',
    }).upgrade(async (tx) => {
      await tx.table('documents').toCollection().modify((doc: Record<string, unknown>) => {
        doc.totalQtyMilli = doc.totalQtyMilli ?? 0;
        doc.totalAmountMilli = doc.totalAmountMilli ?? 0;
        doc.totalCostMilli = doc.totalCostMilli ?? 0;
        doc.sourceDocId = doc.sourceDocId ?? '';
        doc.returnedQtyMilli = doc.returnedQtyMilli ?? 0;
      });
      await tx.table('products').toCollection().modify((p: Record<string, unknown>) => {
        p.isKit = p.isKit ?? false;
      });
      await tx.table('documentItems').toCollection().modify((i: Record<string, unknown>) => {
        i.costPriceMilli = i.costPriceMilli ?? 0;
        i.isGift = i.isGift ?? false;
        i.isKitComponent = i.isKitComponent ?? false;
        i.kitParentId = i.kitParentId ?? '';
      });
      await tx.table('stockFlows').toCollection().modify((f: Record<string, unknown>) => {
        f.batchId = f.batchId ?? '';
        f.costPriceMilli = f.costPriceMilli ?? 0;
        f.prevCostPriceMilli = f.prevCostPriceMilli ?? 0;
      });
    });

    /** M3：中文打印模板 */
    this.version(3).stores({
      printTemplates: 'id, accountId, name, targetKey, isBuiltIn, isDefault, [accountId+targetKey]',
    }).upgrade(async (tx) => {
      await tx.table('accountSets').toCollection().modify((a: Record<string, unknown>) => {
        a.printTemplateEditable = a.printTemplateEditable ?? true;
      });
    });

    /** M4：局域网同步队列、同步状态与本地备份 */
    this.version(4).stores({
      syncChanges: 'id, accountId, table, entityId, version, deviceId, createdAt, [accountId+version]',
      syncMeta: 'id, table, entityId, accountId, version',
      syncStates: 'id, accountId, enabled',
      backups: 'id, accountId, kind, createdAt, [accountId+kind]',
      // 补齐账套与单据明细的 accountId 索引：备份与同步统一按账套取数
      accountSets: 'id, name, isDefault, enabled, accountId',
      documentItems: 'id, documentId, productId, accountId, [documentId+productId]',
    }).upgrade(async (tx) => {
      await tx.table('accountSets').toCollection().modify((a: Record<string, unknown>) => {
        a.accountId = a.accountId ?? a.id;
      });
      // 单据明细通过父单据回填所属账套
      const docs = await tx.table('documents').toArray();
      const owner = new Map<string, string>();
      for (const doc of docs) {
        owner.set(String(doc.id), String(doc.accountId ?? ''));
      }
      await tx.table('documentItems').toCollection().modify((i: Record<string, unknown>) => {
        i.accountId = owner.get(String(i.documentId)) ?? '';
      });
    });
  }

  /** 在事务内取下一个流水号，避免并发重号 */
  async nextSequence(key: string): Promise<number> {
    return this.transaction('rw', this.sequences, async () => {
      const existing = await this.sequences.get(key);
      const next = (existing?.current ?? 0) + 1;
      await this.sequences.put({ key, current: next, updatedAt: nowIso() });
      return next;
    });
  }
}

export const db = new ERPDatabase();

export function nowIso(): string {
  return new Date().toISOString();
}

export function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
