import { db, newId, nowIso } from '../database';
import { recordCreate } from '../../sync/capture';
import { listByAccount } from './masterData';
import type { LedgerEntry, LedgerType, MilliYuan, Operator, Partner } from '../types';

export interface PartnerBalance {
  partnerId: string;
  partnerName: string;
  /** 应收余额（正数为欠款） */
  receivableMilli: MilliYuan;
  /** 应付余额（正数为欠款） */
  payableMilli: MilliYuan;
}

export const LEDGER_TYPE_LABEL: Record<LedgerType, string> = {
  sales_receivable: '销售应收',
  sales_receipt: '销售收款',
  sales_return: '顾客退货',
  purchase_payable: '采购应付',
  purchase_payment: '采购付款',
  purchase_return: '采购退货',
  opening_receivable: '期初应收',
  opening_payable: '期初应付',
};

/** 客户/供货商往来余额 */
export async function getPartnerBalances(accountId: string): Promise<PartnerBalance[]> {
  const partners = await listByAccount<Partner>(db.partners, accountId);
  const entries = await listByAccount<LedgerEntry>(db.ledgerEntries, accountId);
  const map = new Map<string, PartnerBalance>();
  for (const partner of partners) {
    map.set(partner.id, {
      partnerId: partner.id,
      partnerName: partner.name,
      receivableMilli: partner.openingReceivableMilli,
      payableMilli: partner.openingPayableMilli,
    });
  }
  for (const entry of entries) {
    const balance = map.get(entry.partnerId);
    if (!balance) continue;
    switch (entry.type) {
      case 'sales_receivable':
      case 'opening_receivable':
        balance.receivableMilli += entry.amountMilli;
        break;
      case 'sales_receipt':
      case 'sales_return':
        balance.receivableMilli += entry.amountMilli;
        break;
      case 'purchase_payable':
      case 'opening_payable':
        balance.payableMilli += entry.amountMilli;
        break;
      case 'purchase_payment':
      case 'purchase_return':
        balance.payableMilli += entry.amountMilli;
        break;
    }
  }
  return [...map.values()];
}

/** 往来流水查询 */
export async function listLedgerEntries(
  accountId: string, filter?: { partnerId?: string; type?: LedgerType },
): Promise<LedgerEntry[]> {
  const rows = await listByAccount<LedgerEntry>(db.ledgerEntries, accountId);
  return rows
    .filter((e) => (filter?.partnerId ? e.partnerId === filter.partnerId : true))
    .filter((e) => (filter?.type ? e.type === filter.type : true))
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
}

/** 收款登记：冲减客户应收 */
export async function createReceipt(
  accountId: string,
  partnerId: string,
  amountMilli: MilliYuan,
  date: string,
  remark: string,
  operator: Operator,
): Promise<LedgerEntry> {
  if (amountMilli <= 0) throw new Error('收款金额必须大于 0');
  const partner = await db.partners.get(partnerId);
  if (!partner || partner.accountId !== accountId) throw new Error('客户不存在');
  return db.transaction('rw', [db.ledgerEntries, db.auditLogs, db.syncChanges, db.syncMeta], async () => {
    const ts = nowIso();
    const entry: LedgerEntry = {
      id: newId(), accountId, partnerId, type: 'sales_receipt', amountMilli: -amountMilli,
      docId: '', docNo: '', date, remark, createdAt: ts, updatedAt: ts,
    };
    await db.ledgerEntries.put(entry);
    await recordCreate(accountId, 'ledgerEntries', entry.id, entry as unknown as Record<string, unknown>);
    await db.auditLogs.put({
      id: newId(), accountId, operatorId: operator.id, operatorName: operator.displayName,
      action: '收款登记', targetType: '收款', targetId: entry.id, detail: `${partner.name} ${amountMilli / 10000}`,
      ip: '本机', createdAt: ts, updatedAt: ts,
    });
    return entry;
  });
}

/** 付款登记：冲减供货商应付 */
export async function createPayment(
  accountId: string,
  partnerId: string,
  amountMilli: MilliYuan,
  date: string,
  remark: string,
  operator: Operator,
): Promise<LedgerEntry> {
  if (amountMilli <= 0) throw new Error('付款金额必须大于 0');
  const partner = await db.partners.get(partnerId);
  if (!partner || partner.accountId !== accountId) throw new Error('供货商不存在');
  return db.transaction('rw', [db.ledgerEntries, db.auditLogs, db.syncChanges, db.syncMeta], async () => {
    const ts = nowIso();
    const entry: LedgerEntry = {
      id: newId(), accountId, partnerId, type: 'purchase_payment', amountMilli: -amountMilli,
      docId: '', docNo: '', date, remark, createdAt: ts, updatedAt: ts,
    };
    await db.ledgerEntries.put(entry);
    await recordCreate(accountId, 'ledgerEntries', entry.id, entry as unknown as Record<string, unknown>);
    await db.auditLogs.put({
      id: newId(), accountId, operatorId: operator.id, operatorName: operator.displayName,
      action: '付款登记', targetType: '付款', targetId: entry.id, detail: `${partner.name} ${amountMilli / 10000}`,
      ip: '本机', createdAt: ts, updatedAt: ts,
    });
    return entry;
  });
}
