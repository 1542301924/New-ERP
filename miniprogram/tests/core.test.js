const test = require('node:test');
const assert = require('node:assert/strict');
const money = require('../utils/money');
const numbering = require('../utils/numbering');
const inventory = require('../utils/inventory');
const report = require('../utils/stockReportData');
const { createStore, createMemoryStorage } = require('../utils/store');

test('金额与数量毫整数口径', () => {
  assert.equal(money.yuanToMilli('12.3456'), 123456);
  assert.equal(money.formatMilliYuan(123456), '12.35');
  assert.equal(money.qtyToMilli('1.25'), 1250);
  assert.equal(money.formatMilliQty(1250), '1.25');
  assert.equal(money.multiplyMilliYuan(70000, 2000), 140000);
});

test('单号格式冻结为 前缀+YYMMDD+4位流水', () => {
  assert.equal(numbering.formatDocumentNo('sales', '2026-12-29', 1), 'XS2612290001');
  assert.equal(numbering.formatDocumentNo('purchase_in', '2026-01-05', 12), 'RK2601050012');
  assert.throws(() => numbering.formatDocumentNo('sales', '20261229', 1));
});

test('加权平均入库成本合并与 FIFO 出库禁止负库存', () => {
  const state = { batches: [], flows: [] };
  let seq = 0;
  const nextId = (k) => k + '_' + (++seq);
  const now = '2026-12-29T10:00:00.000Z';
  inventory.postInbound(state, {
    nextId, now, warehouseId: 'w1', productId: 'p1', qtyMilli: 2000, priceMilli: 10000,
    date: '2026-12-28', method: 'weighted_average', docType: 'purchase_in',
    docId: 'd1', docNo: 'RK2612280001', remark: '',
  });
  const r2 = inventory.postInbound(state, {
    nextId, now, warehouseId: 'w1', productId: 'p1', qtyMilli: 2000, priceMilli: 12000,
    date: '2026-12-29', method: 'weighted_average', docType: 'purchase_in',
    docId: 'd2', docNo: 'RK2612290001', remark: '',
  });
  assert.equal(r2.costPriceMilli, 11000);
  assert.equal(state.batches.length, 1);
  assert.equal(state.batches[0].qtyMilli, 4000);
  const out = inventory.postOutbound(state, {
    nextId, now, warehouseId: 'w1', productId: 'p1', qtyMilli: 1500,
    method: 'weighted_average', docType: 'sales', docId: 'd3', docNo: 'XS2612290001', remark: '',
  });
  assert.equal(out.costAmountMilli, 16500);
  assert.equal(state.batches[0].qtyMilli, 2500);
  assert.throws(
    () => inventory.postOutbound(state, {
      nextId, now, warehouseId: 'w1', productId: 'p1', qtyMilli: 3000,
      method: 'weighted_average', docType: 'sales', docId: 'd4', docNo: 'XS2612290002', remark: '',
    }),
    /禁止负库存/,
  );
});

test('本地存储开单、毛利、库存预警、作废与备份恢复', () => {
  const storage = createMemoryStorage();
  const store = createStore(storage);
  const state = store.init();
  const wh = state.warehouses[0].id;
  const prod = state.products[1].id; // 乌线270g/60，最低库存 10

  const inRes = store.createDocument(state, {
    type: 'purchase_in', date: '2026-12-28', warehouseId: wh,
    partnerId: state.partners[1].id, remark: '期初采购',
    items: [{ productId: prod, qty: 20, price: 7 }],
  });
  assert.equal(inRes.ok, true);
  assert.equal(inRes.doc.no, 'RK2612280001');

  const sale = store.createDocument(state, {
    type: 'sales', date: '2026-12-29', warehouseId: wh,
    partnerId: state.partners[0].id, remark: '柜台销售',
    items: [{ productId: prod, qty: 15, price: 10 }],
  });
  assert.equal(sale.ok, true);
  assert.equal(sale.doc.no, 'XS2612290001');
  assert.equal(sale.doc.totalAmountMilli, 1500000);
  assert.equal(sale.doc.totalCostMilli, 1050000);

  const stock = report.buildStockData(state, {});
  assert.equal(stock.cards.length, 1);
  assert.equal(stock.cards[0].qtyText, '5');
  assert.equal(stock.cards[0].amountText, '35.00');
  assert.equal(stock.alarms.length, 1);
  assert.equal(stock.alarms[0].shortageText, '5');
  assert.equal(stock.flows.length, 2);

  const now = new Date(2026, 11, 29, 12, 0, 0);
  const rep = report.buildReportData(state, 'today', now);
  assert.equal(rep.totals.salesText, '150.00');
  assert.equal(rep.totals.costText, '105.00');
  assert.equal(rep.totals.grossText, '45.00');
  assert.equal(rep.totals.grossRateText, '30.0%');
  assert.equal(report.inReportRange('2026-12-28', 'today', now), false);
  assert.equal(report.inReportRange('2026-12-28', 'week', now), true);

  // 负库存拦截且不污染已保存状态
  const before = storage.getItem(store.STORAGE_KEY);
  const bad = store.createDocument(state, {
    type: 'sales', date: '2026-12-29', warehouseId: wh,
    partnerId: state.partners[0].id,
    items: [{ productId: prod, qty: 99, price: 10 }],
  });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /禁止负库存/);
  assert.equal(storage.getItem(store.STORAGE_KEY), before);
  assert.equal(report.buildStockData(store.load(), {}).cards[0].qtyMilli, 5000);

  // 作废回滚：最后一条流水属于本销售单
  const voidRes = store.voidDocument(state, sale.doc.id);
  assert.equal(voidRes.ok, true);
  assert.equal(report.buildStockData(state, {}).cards[0].qtyText, '20');

  const backup = store.exportBackup();
  const restored = createStore(createMemoryStorage());
  assert.equal(restored.importBackup(backup).ok, true);
  assert.equal(restored.load().documents.length, 2);
  assert.equal(restored.importBackup('{"version":99}').ok, false);
});
