import { multiplyMilliYuan } from '../db/money';
import type {
  Product, StockBatch, StockDocument, StockDocumentItem, StockFlow, Warehouse,
} from '../db/types';

/** 移动端库存/报表聚合：与桌面端同源口径，但输出适合卡片渲染的数据结构 */

export interface BatchCard {
  id: string;
  warehouseId: string;
  warehouseName: string;
  batchNo: string;
  inboundDate: string;
  qtyMilli: number;
  costPriceMilli: number;
  amountMilli: number;
}

export interface StockCard {
  productId: string;
  code: string;
  name: string;
  spec: string;
  unit: string;
  qtyMilli: number;
  amountMilli: number;
  minStockMilli: number;
  isAlarm: boolean;
  shortageMilli: number;
  batches: BatchCard[];
}

export interface FlowCard {
  id: string;
  createdAt: string;
  docNo: string;
  productId: string;
  productName: string;
  productCode: string;
  batchNo: string;
  warehouseName: string;
  qtyDeltaMilli: number;
  amountDeltaMilli: number;
  remark: string;
}

export interface MobileStockFilter {
  keyword?: string;
  warehouseId?: string;
}

export interface MobileStockData {
  cards: StockCard[];
  alarms: StockCard[];
  flows: FlowCard[];
  totals: {
    productCount: number;
    totalQtyMilli: number;
    totalAmountMilli: number;
    alarmCount: number;
  };
}

export type ReportRange = 'all' | 'today' | 'week' | 'month';

export const REPORT_RANGES: { key: ReportRange; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'today', label: '今日' },
  { key: 'week', label: '近7天' },
  { key: 'month', label: '本月' },
];

export interface ReportSummaryRow {
  productId: string;
  code: string;
  name: string;
  unit: string;
  inMilli: number;
  outMilli: number;
  endMilli: number;
  qtyMilli: number;
}

export interface CostCard {
  id: string;
  no: string;
  date: string;
  typeLabel: string;
  totalQtyMilli: number;
  costMilli: number;
}

export interface SalesCard {
  id: string;
  no: string;
  date: string;
  totalAmountMilli: number;
  costMilli: number;
  grossMilli: number;
  grossRate: number | null;
}

export interface MobileReportData {
  summaryRows: ReportSummaryRow[];
  costCards: CostCard[];
  salesCards: SalesCard[];
  totals: {
    salesMilli: number;
    costMilli: number;
    grossMilli: number;
    grossRate: number | null;
  };
}

export function localDateStr(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** 单据日期区间过滤（YYYY-MM-DD 字典序即时间序） */
export function inReportRange(date: string, range: ReportRange, now = new Date()): boolean {
  if (range === 'all') return true;
  const today = localDateStr(now);
  if (range === 'today') return date === today;
  if (range === 'month') return date.slice(0, 7) === today.slice(0, 7) && date <= today;
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
  return date >= localDateStr(from) && date <= today;
}

export interface StockInput {
  products: Product[];
  warehouses: Warehouse[];
  batches: StockBatch[];
  flows: StockFlow[];
}

/** 库存聚合：按商品分组汇总批次，计算预警与流水卡片 */
export function buildMobileStockData(input: StockInput, filter: MobileStockFilter = {}): MobileStockData {
  const { products, warehouses, batches, flows } = input;
  const keyword = (filter.keyword ?? '').trim().toLowerCase();
  const warehouseName = new Map(warehouses.map((w) => [w.id, w.name]));
  const productById = new Map(products.map((p) => [p.id, p]));

  const matchKeyword = (product: Product | undefined, batchNo: string) => {
    if (!keyword) return true;
    return [product?.code, product?.name, product?.spec, batchNo]
      .some((v) => (v ?? '').toLowerCase().includes(keyword));
  };

  const grouped = new Map<string, StockCard>();
  for (const batch of batches) {
    if (filter.warehouseId && batch.warehouseId !== filter.warehouseId) continue;
    const product = productById.get(batch.productId);
    if (!matchKeyword(product, batch.batchNo)) continue;
    const card = grouped.get(batch.productId) ?? {
      productId: batch.productId,
      code: product?.code ?? '',
      name: product?.name ?? '',
      spec: product?.spec ?? '',
      unit: product?.unit ?? '',
      qtyMilli: 0,
      amountMilli: 0,
      minStockMilli: product?.minStockMilli ?? 0,
      isAlarm: false,
      shortageMilli: 0,
      batches: [],
    };
    const amountMilli = multiplyMilliYuan(batch.costPriceMilli, batch.qtyMilli);
    card.batches.push({
      id: batch.id,
      warehouseId: batch.warehouseId,
      warehouseName: warehouseName.get(batch.warehouseId) ?? '',
      batchNo: batch.batchNo,
      inboundDate: batch.inboundDate,
      qtyMilli: batch.qtyMilli,
      costPriceMilli: batch.costPriceMilli,
      amountMilli,
    });
    card.qtyMilli += batch.qtyMilli;
    card.amountMilli += amountMilli;
    grouped.set(batch.productId, card);
  }

  const cards = [...grouped.values()]
    .map((card) => ({
      ...card,
      batches: card.batches.sort((a, b) => a.batchNo.localeCompare(b.batchNo) || a.inboundDate.localeCompare(b.inboundDate)),
      isAlarm: card.minStockMilli > 0 && card.qtyMilli < card.minStockMilli,
      shortageMilli: card.minStockMilli > 0 ? Math.max(0, card.minStockMilli - card.qtyMilli) : 0,
    }))
    .sort((a, b) => a.code.localeCompare(b.code) || a.name.localeCompare(b.name));

  const alarms = cards.filter((c) => c.isAlarm);
  const flowCards: FlowCard[] = flows
    .filter((f) => {
      if (filter.warehouseId && f.warehouseId !== filter.warehouseId) return false;
      if (!keyword) return true;
      const product = productById.get(f.productId);
      return [product?.code, product?.name, f.docNo, f.batchNo, f.remark]
        .some((v) => (v ?? '').toLowerCase().includes(keyword));
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 200)
    .map((f) => ({
      id: f.id,
      createdAt: f.createdAt,
      docNo: f.docNo,
      productId: f.productId,
      productName: productById.get(f.productId)?.name ?? '',
      productCode: productById.get(f.productId)?.code ?? '',
      batchNo: f.batchNo,
      warehouseName: warehouseName.get(f.warehouseId) ?? '',
      qtyDeltaMilli: f.qtyDeltaMilli,
      amountDeltaMilli: f.amountDeltaMilli,
      remark: f.remark,
    }));

  return {
    cards,
    alarms,
    flows: flowCards,
    totals: {
      productCount: cards.length,
      totalQtyMilli: cards.reduce((s, c) => s + c.qtyMilli, 0),
      totalAmountMilli: cards.reduce((s, c) => s + c.amountMilli, 0),
      alarmCount: alarms.length,
    },
  };
}

export interface ReportInput {
  docs: Array<StockDocument & { costMilli: number; grossMilli: number }>;
  docItems: StockDocumentItem[];
  products: Product[];
  batches: StockBatch[];
}

/** 报表聚合：结存取当前批次，入出库/销售/毛利按选定日期区间内的已审核单据统计 */
export function buildMobileReportData(input: ReportInput, range: ReportRange = 'all', now = new Date()): MobileReportData {
  const { docs, docItems, products, batches } = input;
  const inRangeDocs = docs.filter((d) => inReportRange(d.date, range, now));
  const docById = new Map(inRangeDocs.map((d) => [d.id, d]));
  const productById = new Map(products.map((p) => [p.id, p]));

  const summaryMap = new Map<string, ReportSummaryRow>();
  const ensure = (productId: string) => {
    const product = productById.get(productId);
    const row = summaryMap.get(productId) ?? {
      productId, code: product?.code ?? '', name: product?.name ?? '', unit: product?.unit ?? '',
      inMilli: 0, outMilli: 0, endMilli: 0, qtyMilli: 0,
    };
    summaryMap.set(productId, row);
    return row;
  };
  for (const batch of batches) {
    const row = ensure(batch.productId);
    row.endMilli += multiplyMilliYuan(batch.costPriceMilli, batch.qtyMilli);
    row.qtyMilli += batch.qtyMilli;
  }
  for (const item of docItems) {
    const doc = docById.get(item.documentId);
    if (!doc) continue;
    const row = ensure(item.productId);
    if (doc.type === 'sales' || doc.type === 'dept_issue' || doc.type === 'stocktake_loss') {
      row.outMilli += multiplyMilliYuan(item.costPriceMilli, item.qtyMilli);
    } else {
      row.inMilli += multiplyMilliYuan(item.priceMilli, item.qtyMilli);
    }
  }
  const summaryRows = [...summaryMap.values()].sort((a, b) => a.code.localeCompare(b.code) || a.name.localeCompare(b.name));

  const byDateDesc = (a: { date: string; no: string }, b: { date: string; no: string }) =>
    b.date.localeCompare(a.date) || b.no.localeCompare(a.no);

  const costCards: CostCard[] = inRangeDocs
    .filter((d) => d.type === 'sales' || d.type === 'dept_issue' || d.type === 'stocktake_loss')
    .sort(byDateDesc)
    .map((d) => ({
      id: d.id, no: d.no, date: d.date,
      typeLabel: d.type === 'sales' ? '商品销售' : d.type === 'dept_issue' ? '部门领用' : '库存盘亏',
      totalQtyMilli: d.totalQtyMilli, costMilli: d.costMilli,
    }));

  const salesCards: SalesCard[] = inRangeDocs
    .filter((d) => d.type === 'sales')
    .sort(byDateDesc)
    .map((d) => ({
      id: d.id, no: d.no, date: d.date,
      totalAmountMilli: d.totalAmountMilli, costMilli: d.costMilli, grossMilli: d.grossMilli,
      grossRate: d.totalAmountMilli > 0 ? (d.grossMilli / d.totalAmountMilli) * 100 : null,
    }));

  const salesMilli = salesCards.reduce((s, d) => s + d.totalAmountMilli, 0);
  const grossMilli = salesCards.reduce((s, d) => s + d.grossMilli, 0);
  return {
    summaryRows,
    costCards,
    salesCards,
    totals: {
      salesMilli,
      costMilli: costCards.reduce((s, d) => s + d.costMilli, 0),
      grossMilli,
      grossRate: salesMilli > 0 ? (grossMilli / salesMilli) * 100 : null,
    },
  };
}
