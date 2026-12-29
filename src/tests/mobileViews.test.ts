import { describe, it, expect } from 'vitest';
import {
  buildMobileStockData, buildMobileReportData, inReportRange,
  type ReportInput, type StockInput,
} from '../mobile/stockReportData';
import type {
  Product, StockBatch, StockDocument, StockDocumentItem, StockFlow, Warehouse,
} from '../db/types';

const NOW = new Date(2026, 11, 29, 12, 0, 0); // 2026-12-29 本地时间

function wh(id: string, name: string): Warehouse {
  return { id, accountId: 'acc_default', code: id, name, warehouseType: '', address: '', manager: '', enabled: true } as Warehouse;
}
function prod(id: string, code: string, name: string, minStockMilli = 0): Product {
  return {
    id, accountId: 'acc_default', code, name, spec: '标准', unit: '箱',
    minStockMilli, costPriceMilli: 100000, salePriceMilli: 150000, disabled: false,
  } as Product;
}
function batch(id: string, productId: string, warehouseId: string, batchNo: string, qtyMilli: number, costPriceMilli = 100000): StockBatch {
  return {
    id, accountId: 'acc_default', productId, warehouseId, batchNo,
    inboundDate: '2026-12-01', qtyMilli, costPriceMilli, isOpening: false,
  } as StockBatch;
}
function flow(id: string, productId: string, warehouseId: string, docNo: string, qtyDeltaMilli: number, createdAt: string): StockFlow {
  return {
    id, accountId: 'acc_default', productId, warehouseId, batchNo: 'B001', docNo,
    qtyDeltaMilli, amountDeltaMilli: 0, remark: '', createdAt,
  } as StockFlow;
}
function doc(id: string, no: string, date: string, type: StockDocument['type'], totalAmountMilli: number, costMilli: number): StockDocument & { costMilli: number; grossMilli: number } {
  return {
    id, accountId: 'acc_default', no, date, type, status: 'approved',
    totalQtyMilli: 2000, totalAmountMilli, costMilli, grossMilli: totalAmountMilli - costMilli,
  } as StockDocument & { costMilli: number; grossMilli: number };
}
function item(id: string, documentId: string, productId: string, qtyMilli: number, priceMilli: number, costPriceMilli: number): StockDocumentItem {
  return { id, documentId, productId, qtyMilli, priceMilli, costPriceMilli } as StockDocumentItem;
}

const stockInput: StockInput = {
  products: [prod('p1', 'SP000001', '乌线', 5000), prod('p2', 'SP000002', '纸箱')],
  warehouses: [wh('w1', '主仓'), wh('w2', '二号仓')],
  batches: [
    batch('b1', 'p1', 'w1', 'B001', 2000, 100000), // 10 元 × 2 件 = 20.00 元
    batch('b2', 'p1', 'w2', 'B002', 1000, 120000), // 12 元 × 1 件 = 12.00 元
    batch('b3', 'p2', 'w1', 'B003', 4000, 50000),  // 5 元 × 4 件 = 20.00 元
  ],
  flows: [
    flow('f1', 'p1', 'w1', 'XS2612290001', -2000, '2026-12-29T10:00:00.000Z'),
    flow('f2', 'p2', 'w1', 'CG2612280001', 4000, '2026-12-28T09:00:00.000Z'),
  ],
};

describe('P1 移动端专用库存聚合', () => {
  it('按商品合并批次，金额按毫整数精确计算', () => {
    const data = buildMobileStockData(stockInput);
    expect(data.cards.map((c) => c.code)).toEqual(['SP000001', 'SP000002']);
    const p1 = data.cards[0];
    expect(p1.qtyMilli).toBe(3000);
    expect(p1.amountMilli).toBe(320000); // 20 + 12 元
    expect(p1.batches.map((b) => b.warehouseName)).toEqual(['主仓', '二号仓']);
    expect(data.totals).toEqual({
      productCount: 2, totalQtyMilli: 7000, totalAmountMilli: 520000, alarmCount: 1,
    });
  });

  it('库存预警只纳入设置了最低库存且低于阈值的商品，并给出缺口', () => {
    const alarms = buildMobileStockData(stockInput).alarms;
    expect(alarms).toHaveLength(1);
    expect(alarms[0].productId).toBe('p1');
    expect(alarms[0].shortageMilli).toBe(2000);
  });

  it('仓库与关键词筛选同时作用于批次、汇总与流水', () => {
    const byWh = buildMobileStockData(stockInput, { warehouseId: 'w1' });
    expect(byWh.cards[0].batches).toHaveLength(1);
    expect(byWh.cards[0].qtyMilli).toBe(2000);
    expect(byWh.cards[0].isAlarm).toBe(true);
    expect(byWh.flows.map((f) => f.docNo)).toEqual(['XS2612290001', 'CG2612280001']);

    const byWh2 = buildMobileStockData(stockInput, { warehouseId: 'w2' });
    expect(byWh2.totals.totalAmountMilli).toBe(120000);
    expect(byWh2.flows).toHaveLength(0);

    const byKeyword = buildMobileStockData(stockInput, { keyword: 'B003' });
    expect(byKeyword.cards.map((c) => c.code)).toEqual(['SP000002']);
    expect(byKeyword.totals.totalQtyMilli).toBe(4000);

    const byDocNo = buildMobileStockData(stockInput, { keyword: 'CG261228' });
    expect(byDocNo.flows.map((f) => f.id)).toEqual(['f2']);
  });

  it('流水按时间倒序并带出商品名与仓库名', () => {
    const flows = buildMobileStockData(stockInput).flows;
    expect(flows.map((f) => f.id)).toEqual(['f1', 'f2']);
    expect(flows[0].productName).toBe('乌线');
    expect(flows[0].warehouseName).toBe('主仓');
    expect(flows[0].qtyDeltaMilli).toBeLessThan(0);
  });
});

const reportInput: ReportInput = {
  docs: [
    doc('d1', 'XS2612290001', '2026-12-29', 'sales', 300000, 200000),
    doc('d2', 'XS2610200001', '2026-12-20', 'sales', 150000, 100000),
    doc('d3', 'CG2612280001', '2026-12-28', 'purchase_in', 0, 0),
    doc('d4', 'LL2610290001', '2026-10-29', 'dept_issue', 0, 50000),
  ],
  docItems: [
    item('i1', 'd1', 'p1', 2000, 150000, 100000), // 销售出库成本 20.00
    item('i2', 'd2', 'p1', 1000, 150000, 100000), // 销售出库成本 10.00
    item('i3', 'd3', 'p1', 4000, 100000, 100000), // 入库 40.00
    item('i4', 'd4', 'p2', 500, 0, 50000),        // 部门领用成本 2.50
  ],
  products: stockInput.products,
  batches: stockInput.batches,
};

describe('P1 移动端专用报表聚合', () => {
  it('日期区间过滤：今日/近7天/本月/全部，且排除未来日期', () => {
    expect(inReportRange('2026-12-29', 'today', NOW)).toBe(true);
    expect(inReportRange('2026-12-28', 'today', NOW)).toBe(false);
    expect(inReportRange('2026-12-23', 'week', NOW)).toBe(true);
    expect(inReportRange('2026-12-22', 'week', NOW)).toBe(false);
    expect(inReportRange('2026-12-01', 'month', NOW)).toBe(true);
    expect(inReportRange('2026-12-30', 'month', NOW)).toBe(false);
    expect(inReportRange('2026-10-29', 'all', NOW)).toBe(true);
  });

  it('全部区间：进销存汇总、发货成本、销售毛利与桌面端口径一致', () => {
    const data = buildMobileReportData(reportInput, 'all', NOW);
    const p1 = data.summaryRows.find((r) => r.productId === 'p1')!;
    expect(p1.inMilli).toBe(400000);   // 40.00 入库
    expect(p1.outMilli).toBe(300000);  // 20 + 10 元出库成本
    expect(p1.endMilli).toBe(320000);  // 当前结存 32.00
    expect(p1.qtyMilli).toBe(3000);

    expect(data.costCards.map((c) => c.no)).toEqual([
      'XS2612290001', 'XS2610200001', 'LL2610290001',
    ]);
    expect(data.salesCards.map((c) => c.no)).toEqual(['XS2612290001', 'XS2610200001']);
    expect(data.totals.salesMilli).toBe(450000);
    expect(data.totals.costMilli).toBe(350000); // 2000 + 1000 + 500(部门领用)
    expect(data.totals.grossMilli).toBe(150000);
    expect(data.totals.grossRate).toBeCloseTo((150000 / 450000) * 100, 6);
    expect(data.salesCards[0].grossRate).toBeCloseTo((100000 / 300000) * 100, 6);
  });

  it('区间筛选只影响流量与销售统计，当前结存保持不变', () => {
    const today = buildMobileReportData(reportInput, 'today', NOW);
    expect(today.salesCards.map((c) => c.no)).toEqual(['XS2612290001']);
    expect(today.costCards).toHaveLength(1);
    expect(today.totals.salesMilli).toBe(300000);
    expect(today.totals.grossMilli).toBe(100000);
    expect(today.summaryRows.find((r) => r.productId === 'p1')!.endMilli).toBe(320000);
    expect(today.summaryRows.find((r) => r.productId === 'p1')!.inMilli).toBe(0);
  });

  it('无销售单据时毛利率返回 null，避免除零', () => {
    const empty = buildMobileReportData({
      docs: [], docItems: [], products: [], batches: [],
    }, 'all', NOW);
    expect(empty.totals.grossRate).toBeNull();
    expect(empty.summaryRows).toEqual([]);
    expect(empty.salesCards).toEqual([]);
  });
});
