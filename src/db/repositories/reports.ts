import { db } from '../database';
import { formatMilliQty, formatMilliYuan, multiplyMilliYuan } from '../money';
import { listDocumentItems, listDocumentsWithCost } from './documents';
import { getPartnerBalances, listLedgerEntries } from './ledger';
import { listByAccount } from './masterData';
import type {
  Partner, Product, StockBatch, StockDocument, StockDocumentItem, Warehouse,
} from '../types';

/** 报表定义 */
export interface ReportDef {
  /** 报表键 */
  key: string;
  /** 中文名称 */
  名称: string;
  /** 所属分类 */
  分类: '入库管理类' | '出库管理类' | '库存管理类' | '统计报表类' | '往来帐款类' | '系统设置类';
  /** 说明 */
  说明: string;
  /** 表头 */
  表头: string[];
  /** 取数 */
  取行: (ctx: ReportData) => string[][];
}

/** 报表所需的基础数据 */
export interface ReportData {
  accountId: string;
  docs: Array<StockDocument & { costMilli: number; grossMilli: number }>;
  items: StockDocumentItem[];
  products: Product[];
  batches: StockBatch[];
  partners: Partner[];
  warehouses: { id: string; name: string }[];  balances: Awaited<ReturnType<typeof getPartnerBalances>>;
  receipts: Awaited<ReturnType<typeof listLedgerEntries>>;
}

const OUT_TYPES = ['sales', 'dept_issue', 'stocktake_loss'];

function typeName(type: string): string {
  const map: Record<string, string> = {
    purchase_in: '采购入库', purchase_return: '采购退货', production_in: '生产入库',
    defect_rework: '次品返工', sales: '商品销售', customer_return: '顾客退货',
    dept_issue: '部门领用', dept_return: '部门退回', stocktake_surplus: '库存盘盈',
    stocktake_loss: '库存盘亏', receipt: '收款', payment: '付款',
  };
  return map[type] ?? type;
}

/** 加载全部报表基础数据 */
export async function loadReportData(accountId: string): Promise<ReportData> {
  const [docs, products, batches, partners, warehouses, balances, receipts] = await Promise.all([
    listDocumentsWithCost(accountId, { status: 'approved' }),
    listByAccount<Product>(db.products, accountId),
    listByAccount<StockBatch>(db.stockBatches, accountId),
    listByAccount<Partner>(db.partners, accountId),
    listByAccount<Warehouse>(db.warehouses, accountId),
    getPartnerBalances(accountId),
    listLedgerEntries(accountId),
  ]);
  const itemLists = await Promise.all(docs.map((d) => listDocumentItems(d.id)));
  return {
    accountId, docs, items: itemLists.flat(), products, batches, partners, warehouses,
    balances, receipts,
  };
}

/** 一期 16 张统计 / 明细报表定义 */
export const REPORTS: ReportDef[] = [
  {
    key: 'purchase_summary_all', 名称: '进销存汇总表', 分类: '统计报表类',
    说明: '按商品汇总入库金额、出库成本与当前结存',
    表头: ['商品编号', '商品名称', '单位', '入库金额', '出库成本', '结存金额', '结存数量'],
    取行: (d) => {
      const map = new Map<string, { inMilli: number; outMilli: number; endMilli: number; qtyMilli: number }>();
      const ensure = (pid: string) => {
        const exist = map.get(pid);
        if (exist) return exist;
        const row = { inMilli: 0, outMilli: 0, endMilli: 0, qtyMilli: 0 };
        map.set(pid, row);
        return row;
      };
      for (const batch of d.batches) {
        const row = ensure(batch.productId);
        row.endMilli += multiplyMilliYuan(batch.costPriceMilli, batch.qtyMilli);
        row.qtyMilli += batch.qtyMilli;
      }
      for (const item of d.items) {
        const doc = d.docs.find((x) => x.id === item.documentId);
        if (!doc) continue;
        const row = ensure(item.productId);
        if (OUT_TYPES.includes(doc.type)) row.outMilli += multiplyMilliYuan(item.costPriceMilli, item.qtyMilli);
        else row.inMilli += multiplyMilliYuan(item.priceMilli, item.qtyMilli);
      }
      return [...map.entries()].map(([pid, v]) => {
        const p = d.products.find((x) => x.id === pid);
        return [p?.code ?? '', p?.name ?? '', p?.unit ?? '',
          formatMilliYuan(v.inMilli), formatMilliYuan(v.outMilli),
          formatMilliYuan(v.endMilli), formatMilliQty(v.qtyMilli)];
      });
    },
  },
  {
    key: 'purchase_detail', 名称: '进销存明细表', 分类: '统计报表类',
    说明: '逐条列出所有生效单据的商品明细与成本',
    表头: ['单号', '日期', '类型', '商品名称', '规格', '单位', '数量', '单价', '金额', '结转成本'],
    取行: (d) => d.items.map((item) => {
      const doc = d.docs.find((x) => x.id === item.documentId);
      return [doc?.no ?? '', doc?.date ?? '', typeName(doc?.type ?? ''), item.productName, item.spec,
        item.unit, formatMilliQty(item.qtyMilli), formatMilliYuan(item.priceMilli),
        formatMilliYuan(item.amountMilli), formatMilliYuan(multiplyMilliYuan(item.costPriceMilli, item.qtyMilli))];
    }),
  },
  {
    key: 'cost_summary', 名称: '发货成本汇总表', 分类: '统计报表类',
    说明: '按出库单汇总结转成本',
    表头: ['单号', '日期', '类型', '往来单位', '数量', '结转成本（元）'],
    取行: (d) => d.docs.filter((x) => OUT_TYPES.includes(x.type)).map((doc) => [
      doc.no, doc.date, typeName(doc.type),
      d.partners.find((p) => p.id === doc.partnerId)?.name ?? '—',
      formatMilliQty(doc.totalQtyMilli), formatMilliYuan(doc.costMilli),
    ]),
  },
  {
    key: 'gross_summary', 名称: '销售毛利汇总表', 分类: '统计报表类',
    说明: '按销售单统计收入、成本与毛利',
    表头: ['单号', '日期', '客户', '销售金额', '发货成本', '毛利', '毛利率'],
    取行: (d) => d.docs.filter((x) => x.type === 'sales').map((doc) => [
      doc.no, doc.date, d.partners.find((p) => p.id === doc.partnerId)?.name ?? '—',
      formatMilliYuan(doc.totalAmountMilli), formatMilliYuan(doc.costMilli),
      formatMilliYuan(doc.grossMilli),
      doc.totalAmountMilli > 0 ? `${((doc.grossMilli / doc.totalAmountMilli) * 100).toFixed(1)}%` : '—',
    ]),
  },
  {
    key: 'purchase_summary', 名称: '出库统计表', 分类: '出库管理类',
    说明: '按出库类型汇总出库数量与金额',
    表头: ['出库类型', '单据数', '合计数量', '合计金额（元）', '结转成本（元）'],
    取行: (d) => {
      const map = new Map<string, { count: number; qty: number; amount: number; cost: number }>();
      for (const doc of d.docs.filter((x) => OUT_TYPES.includes(x.type))) {
        const row = map.get(doc.type) ?? { count: 0, qty: 0, amount: 0, cost: 0 };
        row.count += 1;
        row.qty += doc.totalQtyMilli;
        row.amount += doc.totalAmountMilli;
        row.cost += doc.costMilli;
        map.set(doc.type, row);
      }
      return [...map.entries()].map(([type, v]) => [
        typeName(type), String(v.count), formatMilliQty(v.qty),
        formatMilliYuan(v.amount), formatMilliYuan(v.cost),
      ]);
    },
  },
  {
    key: 'return_summary', 名称: '退库统计表', 分类: '出库管理类',
    说明: '统计各类退货入库单据',
    表头: ['单号', '日期', '类型', '往来单位', '数量', '金额（元）'],
    取行: (d) => d.docs.filter((x) => x.type === 'customer_return' || x.type === 'purchase_return').map((doc) => [
      doc.no, doc.date, typeName(doc.type),
      d.partners.find((p) => p.id === doc.partnerId)?.name ?? '—',
      formatMilliQty(doc.totalQtyMilli), formatMilliYuan(doc.totalAmountMilli),
    ]),
  },
  {
    key: 'stock_query', 名称: '库存查询表', 分类: '库存管理类',
    说明: '按商品与批次查询当前库存',
    表头: ['商品编号', '商品名称', '规格', '单位', '批次号', '仓库', '结存数量', '单位成本', '结存金额'],
    取行: (d) => d.batches.map((batch) => {
      const p = d.products.find((x) => x.id === batch.productId);
      return [p?.code ?? '', p?.name ?? '', p?.spec ?? '', p?.unit ?? '', batch.batchNo,
        d.warehouses.find((w) => w.id === batch.warehouseId)?.name ?? '',
        formatMilliQty(batch.qtyMilli), formatMilliYuan(batch.costPriceMilli),
        formatMilliYuan(multiplyMilliYuan(batch.costPriceMilli, batch.qtyMilli))];
    }),
  },
  {
    key: 'stock_alarm', 名称: '库存报警表', 分类: '库存管理类',
    说明: '列出低于最低库存的商品',
    表头: ['商品编号', '商品名称', '规格', '单位', '当前库存', '最低库存', '缺口', '所属仓库'],
    取行: (d) => {
      const qtyMap = new Map<string, number>();
      for (const batch of d.batches) qtyMap.set(batch.productId, (qtyMap.get(batch.productId) ?? 0) + batch.qtyMilli);
      return d.products.filter((p) => p.minStockMilli > 0 && (qtyMap.get(p.id) ?? 0) < p.minStockMilli)
        .map((p) => [
          p.code, p.name, p.spec, p.unit, formatMilliQty(qtyMap.get(p.id) ?? 0),
          formatMilliQty(p.minStockMilli), formatMilliQty(Math.max(0, p.minStockMilli - (qtyMap.get(p.id) ?? 0))),
          d.warehouses.find((w) => w.id === p.warehouseId)?.name ?? '',
        ]);
    },
  },
  {
    key: 'stocktaking', 名称: '库存盘点单', 分类: '库存管理类',
    说明: '盘点底稿：账面数量与实盘数量差异',
    表头: ['商品编号', '商品名称', '规格', '单位', '批次号', '仓库', '账面数量', '实盘数量', '差异'],
    取行: (d) => d.batches.map((batch) => {
      const p = d.products.find((x) => x.id === batch.productId);
      return [p?.code ?? '', p?.name ?? '', p?.spec ?? '', p?.unit ?? '', batch.batchNo,
        d.warehouses.find((w) => w.id === batch.warehouseId)?.name ?? '',
        formatMilliQty(batch.qtyMilli), '', ''];
    }),
  },
  {
    key: 'receivable', 名称: '应收帐表', 分类: '往来帐款类',
    说明: '客户应收余额与欠款状态',
    表头: ['客户名称', '联系电话', '期初应收', '本期发生', '已收金额', '应收余额', '状态'],
    取行: (d) => d.balances.filter((b) => b.receivableMilli !== 0 || d.partners.some((p) => p.id === b.partnerId && p.kind === 'customer'))
        .map((b) => {
          const p = d.partners.find((x) => x.id === b.partnerId);
          if (p && p.kind !== 'customer') return null;
          const current = d.receipts.filter((e) => e.partnerId === b.partnerId);
          const occurred = current.filter((e) => e.type === 'sales_receivable').reduce((s, e) => s + e.amountMilli, 0);
          const received = current.filter((e) => e.type === 'sales_receipt').reduce((s, e) => s + Math.abs(e.amountMilli), 0);
          return [b.partnerName, p?.phone ?? '', formatMilliYuan(p?.openingReceivableMilli ?? 0),
            formatMilliYuan(occurred), formatMilliYuan(received), formatMilliYuan(b.receivableMilli),
            b.receivableMilli > 0 ? '尚有欠款' : '已结清'];
        }).filter((r): r is string[] => r !== null),
  },
  {
    key: 'payable', 名称: '应付帐表', 分类: '往来帐款类',
    说明: '供货商应付余额与欠款状态',
    表头: ['供货商名称', '联系电话', '期初应付', '本期发生', '已付金额', '应付余额', '状态'],
    取行: (d) => d.balances.map((b) => {
      const p = d.partners.find((x) => x.id === b.partnerId);
      if (!p || p.kind !== 'supplier') return null;
      const current = d.receipts.filter((e) => e.partnerId === b.partnerId);
      const occurred = current.filter((e) => e.type === 'purchase_payable').reduce((s, e) => s + e.amountMilli, 0);
      const paid = current.filter((e) => e.type === 'purchase_payment').reduce((s, e) => s + Math.abs(e.amountMilli), 0);
      return [b.partnerName, p.phone ?? '', formatMilliYuan(p.openingPayableMilli ?? 0),
        formatMilliYuan(occurred), formatMilliYuan(paid), formatMilliYuan(b.payableMilli),
        b.payableMilli > 0 ? '尚有欠款' : '已结清'];
    }).filter((r): r is string[] => r !== null),
  },
  {
    key: 'receipt_list', 名称: '收款登记表', 分类: '往来帐款类',
    说明: '全部销售收款流水',
    表头: ['日期', '单号', '客户', '收款金额（元）', '备注'],
    取行: (d) => d.receipts.filter((e) => e.type === 'sales_receipt').map((e) => [
      e.date, e.docNo || '—', d.partners.find((p) => p.id === e.partnerId)?.name ?? '—',
      formatMilliYuan(Math.abs(e.amountMilli)), e.remark,
    ]),
  },
  {
    key: 'payment_list', 名称: '付款登记表', 分类: '往来帐款类',
    说明: '全部采购付款流水',
    表头: ['日期', '单号', '供货商', '付款金额（元）', '备注'],
    取行: (d) => d.receipts.filter((e) => e.type === 'purchase_payment').map((e) => [
      e.date, e.docNo || '—', d.partners.find((p) => p.id === e.partnerId)?.name ?? '—',
      formatMilliYuan(Math.abs(e.amountMilli)), e.remark,
    ]),
  },
  {
    key: 'product_list', 名称: '商品信息表', 分类: '系统设置类',
    说明: '商品档案与库存、价格信息',
    表头: ['商品编号', '商品名称', '规格', '单位', '条码', '最低库存', '进价', '售价', '成本核算方式'],
    取行: (d) => d.products.map((p) => [
      p.code, p.name, p.spec, p.unit, p.barcode || '—', formatMilliQty(p.minStockMilli),
      formatMilliYuan(p.costPriceMilli), formatMilliYuan(p.salePriceMilli),
      p.costMethod === 'fifo' ? '批次先进先出' : '加权平均',
    ]),
  },
  {
    key: 'supplier_list', 名称: '供货商信息表', 分类: '系统设置类',
    说明: '供货商档案',
    表头: ['名称', '联系人', '电话', '税号', '开户行', '账号', '账期（天）', '地址'],
    取行: (d) => d.partners.filter((p) => p.kind === 'supplier').map((p) => [
      p.name, p.contact, p.phone, p.taxNo || '—', p.bankName || '—', p.bankAccount || '—',
      String(p.paymentTermsDays), p.address,
    ]),
  },
  {
    key: 'customer_list', 名称: '客户信息表', 分类: '系统设置类',
    说明: '客户档案',
    表头: ['名称', '联系人', '电话', '税号', '开户行', '账号', '账期（天）', '地址'],
    取行: (d) => d.partners.filter((p) => p.kind === 'customer').map((p) => [
      p.name, p.contact, p.phone, p.taxNo || '—', p.bankName || '—', p.bankAccount || '—',
      String(p.paymentTermsDays), p.address,
    ]),
  },
];

/** 取报表定义 */
export function getReport(key: string): ReportDef | undefined {
  return REPORTS.find((r) => r.key === key);
}

/** 一期 24 张清单中的单据类 */
export interface PhaseOneDoc {
  key: string;
  名称: string;
  分类: '入库管理类' | '出库管理类';
  说明: string;
}

export const PHASE_ONE_DOCS: PhaseOneDoc[] = [
  { key: 'purchase_in', 名称: '采购入库单', 分类: '入库管理类', 说明: '采购到货入库并形成应付账款' },
  { key: 'purchase_return', 名称: '采购退货单', 分类: '入库管理类', 说明: '退货给供货商并冲减应付账款' },
  { key: 'production_in', 名称: '生产入库单', 分类: '入库管理类', 说明: '成品生产完工入库' },
  { key: 'defect_rework', 名称: '次品返工单', 分类: '入库管理类', 说明: '次品返工后重新入库' },
  { key: 'sales', 名称: '商品销售单', 分类: '出库管理类', 说明: '销售开单，支持套件、赠品与条码' },
  { key: 'customer_return', 名称: '顾客退货单', 分类: '出库管理类', 说明: '客户退货入库（需关联原销售单）' },
  { key: 'dept_issue', 名称: '部门领用单', 分类: '出库管理类', 说明: '部门领用出库' },
  { key: 'dept_return', 名称: '部门退回单', 分类: '出库管理类', 说明: '部门领用退回入库' },
];

/** 报表分类顺序（与参考图一致） */
export const REPORT_CATEGORIES = [
  '入库管理类', '出库管理类', '库存管理类', '统计报表类', '往来帐款类', '系统设置类',
] as const;

/** 供单据页打印时复用：取某单据所属报表的可打印模板目标 */
export function reportPrintTarget(key: string): string {
  return key;
}

/** 报表行 → 打印行（用于打印预览） */
export function rowsToPrintRows(headers: string[], rows: string[][]) {
  return rows.map((cells, index) => {
    const row: Record<string, string> = { 序号: String(index + 1) };
    headers.forEach((h, i) => {
      if (h === '商品名称') row['商品名称'] = cells[i] ?? '';
      else if (h === '商品编号') row['商品编号'] = cells[i] ?? '';
      else if (h === '规格') row['规格型号'] = cells[i] ?? '';
      else if (h === '单位') row['单位'] = cells[i] ?? '';
      else if (h === '数量' || h === '结存数量' || h === '合计数量' || h === '账面数量') row['数量'] = cells[i] ?? '';
      else if (h === '单价' || h === '单位成本' || h === '进价') row['单价'] = cells[i] ?? '';
      else if (h === '金额' || h === '结存金额' || h === '合计金额（元）' || h === '结转成本（元）' || h === '销售金额' || h === '发货成本' || h === '应收余额' || h === '应付余额' || h === '售价') row['金额'] = cells[i] ?? '';
      else row['备注'] = row['备注'] ? `${row['备注']}｜${h}：${cells[i] ?? ''}` : `${h}：${cells[i] ?? ''}`;
    });
    return row;
  });
}
