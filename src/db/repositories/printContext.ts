import { db } from '../database';
import { listDocumentItems } from './documents';
import { getPartnerBalances } from './ledger';
import { defaultPrintContext } from '../../print/render';
import { itemToRow, type PrintContext, type PrintRow } from '../../print/fields';

/** 组装单据打印上下文：往来单位、仓库、帐套抬头、前欠欠款 */
export async function buildDocumentPrintContext(
  docId: string,
  overrides?: Partial<PrintContext>,
): Promise<{ ctx: PrintContext; rows: PrintRow[] }> {
  const doc = await db.documents.get(docId);
  if (!doc) throw new Error('单据不存在，无法打印');
  const items = await listDocumentItems(docId);
  const [partner, warehouse] = await Promise.all([
    doc.partnerId ? db.partners.get(doc.partnerId) : Promise.resolve(undefined),
    db.warehouses.get(doc.warehouseId),
  ]);
  const accounts = await db.accountSets.toArray();
  const account = accounts.find((a) => a.id === doc.accountId) ?? accounts[0];

  let previousDebtMilli = 0;
  if (partner) {
    const balances = await getPartnerBalances(doc.accountId);
    previousDebtMilli = balances.find((b) => b.partnerId === partner.id)?.receivableMilli ?? 0;
  }

  const ctx: PrintContext = {
    ...defaultPrintContext(),
    doc,
    items,
    partner,
    warehouse,
    account,
    operatorName: doc.operatorName,
    auditorName: doc.auditorName,
    receivedMilli: doc.receivedAmountMilli,
    previousDebtMilli,
    bankAccount: account?.companyPhone ? `${account.companyName}（${account.companyPhone}）` : '',
    ...overrides,
  };
  const rows = items.map((item, index) => itemToRow(item, index));
  return { ctx, rows };
}

/** 组装报表打印上下文（报表无单据，直接给行数据） */
export function buildReportPrintContext(extras?: Partial<PrintContext>): PrintContext {
  return {
    ...defaultPrintContext(),
    ...extras,
  };
}
