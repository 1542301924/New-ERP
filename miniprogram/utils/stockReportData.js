/**
 * 移动端库存/报表聚合：口径移植自 src/mobile/stockReportData.ts。
 * 同时输出格式化文本字段，便于 WXML 直接绑定（WXML 不支持函数调用）。
 */
const { formatMilliYuan, formatMilliQty, multiplyMilliYuan } = require('./money');

const REPORT_RANGES = [
  { key: 'all', label: '全部' },
  { key: 'today', label: '今日' },
  { key: 'week', label: '近7天' },
  { key: 'month', label: '本月' },
];

function localDateStr(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return y + '-' + m + '-' + d;
}

function inReportRange(date, range, now = new Date()) {
  if (range === 'all') return true;
  const today = localDateStr(now);
  if (range === 'today') return date === today;
  if (range === 'month') return date.slice(0, 7) === today.slice(0, 7) && date <= today;
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
  return date >= localDateStr(from) && date <= today;
}

function buildMobileStockData(input, filter = {}) {
  const { products, warehouses, batches, flows } = input;
  const keyword = (filter.keyword || '').trim().toLowerCase();
  const warehouseName = new Map(warehouses.map((w) => [w.id, w.name]));
  const productById = new Map(products.map((p) => [p.id, p]));
  const matchKeyword = (product, batchNo) => {
    if (!keyword) return true;
    return [product && product.code, product && product.name, product && product.spec, batchNo]
      .some((v) => String(v || '').toLowerCase().includes(keyword));
  };

  const grouped = new Map();
  for (const batch of batches) {
    if (batch.qtyMilli <= 0) continue;
    if (filter.warehouseId && batch.warehouseId !== filter.warehouseId) continue;
    const product = productById.get(batch.productId);
    if (!matchKeyword(product, batch.batchNo)) continue;
    const card = grouped.get(batch.productId) || {
      productId: batch.productId,
      code: product ? product.code : '',
      name: product ? product.name : '',
      spec: product ? product.spec : '',
      unit: product ? product.unit : '',
      qtyMilli: 0,
      amountMilli: 0,
      minStockMilli: product ? product.minStockMilli : 0,
      isAlarm: false,
      shortageMilli: 0,
      batches: [],
    };
    const amountMilli = multiplyMilliYuan(batch.costPriceMilli, batch.qtyMilli);
    card.batches.push({
      id: batch.id,
      warehouseId: batch.warehouseId,
      warehouseName: warehouseName.get(batch.warehouseId) || '',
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
    .map((card) => {
      const result = {
        ...card,
        batches: card.batches.sort((a, b) => a.batchNo.localeCompare(b.batchNo) || a.inboundDate.localeCompare(b.inboundDate)),
        isAlarm: card.minStockMilli > 0 && card.qtyMilli < card.minStockMilli,
        shortageMilli: card.minStockMilli > 0 ? Math.max(0, card.minStockMilli - card.qtyMilli) : 0,
      };
      result.qtyText = formatMilliQty(result.qtyMilli);
      result.amountText = formatMilliYuan(result.amountMilli);
      result.shortageText = formatMilliQty(result.shortageMilli);
      result.minStockText = formatMilliQty(result.minStockMilli);
      result.batchCount = result.batches.length;
      for (const b of result.batches) {
        b.qtyText = formatMilliQty(b.qtyMilli);
        b.costText = formatMilliYuan(b.costPriceMilli);
        b.amountText = formatMilliYuan(b.amountMilli);
      }
      return result;
    })
    .sort((a, b) => a.code.localeCompare(b.code) || a.name.localeCompare(b.name));

  const alarms = cards.filter((c) => c.isAlarm);
  const flowCards = flows
    .filter((f) => {
      if (filter.warehouseId && f.warehouseId !== f.warehouseId) return false;
      if (!keyword) return true;
      const product = productById.get(f.productId);
      return [product && product.code, product && product.name, f.docNo, f.batchNo, f.remark]
        .some((v) => String(v || '').toLowerCase().includes(keyword));
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 200)
    .map((f) => {
      const product = productById.get(f.productId);
      return {
        id: f.id,
        date: f.createdAt.slice(0, 10),
        docNo: f.docNo,
        productName: product ? product.name : '',
        productCode: product ? product.code : '',
        batchNo: f.batchNo,
        warehouseName: warehouseName.get(f.warehouseId) || '',
        qtyDeltaMilli: f.qtyDeltaMilli,
        amountDeltaMilli: f.amountDeltaMilli,
        qtyText: formatMilliQty(Math.abs(f.qtyDeltaMilli)),
        amountText: formatMilliYuan(Math.abs(f.amountDeltaMilli)),
        isIn: f.qtyDeltaMilli > 0,
        remark: f.remark || '',
      };
    });

  return {
    cards,
    alarms,
    flows: flowCards,
    totals: {
      productCount: cards.length,
      totalQtyMilli: cards.reduce((s, c) => s + c.qtyMilli, 0),
      totalAmountMilli: cards.reduce((s, c) => s + c.amountMilli, 0),
      alarmCount: alarms.length,
      totalQtyText: formatMilliQty(cards.reduce((s, c) => s + c.qtyMilli, 0)),
      totalAmountText: formatMilliYuan(cards.reduce((s, c) => s + c.amountMilli, 0)),
    },
  };
}

function buildMobileReportData(input, range = 'all', now = new Date()) {
  const { docs, docItems, products, batches } = input;
  const inRangeDocs = docs.filter((d) => inReportRange(d.date, range, now));
  const docById = new Map(inRangeDocs.map((d) => [d.id, d]));
  const productById = new Map(products.map((p) => [p.id, p]));

  const summaryMap = new Map();
  const ensure = (productId) => {
    const product = productById.get(productId);
    const row = summaryMap.get(productId) || {
      productId,
      code: product ? product.code : '',
      name: product ? product.name : '',
      unit: product ? product.unit : '',
      inMilli: 0, outMilli: 0, endMilli: 0, qtyMilli: 0,
    };
    summaryMap.set(productId, row);
    return row;
  };
  for (const batch of batches) {
    if (batch.qtyMilli <= 0) continue;
    const row = ensure(batch.productId);
    row.endMilli += multiplyMilliYuan(batch.costPriceMilli, batch.qtyMilli);
    row.qtyMilli += batch.qtyMilli;
  }
  for (const item of docItems) {
    const doc = docById.get(item.documentId);
    if (!doc) continue;
    const row = ensure(item.productId);
    if (doc.type === 'sales' || doc.type === 'dept_issue' || doc.type === 'stocktake_loss' || doc.type === 'purchase_return') {
      row.outMilli += multiplyMilliYuan(item.costPriceMilli, item.qtyMilli);
    } else {
      row.inMilli += multiplyMilliYuan(item.priceMilli, item.qtyMilli);
    }
  }
  const summaryRows = [...summaryMap.values()]
    .sort((a, b) => a.code.localeCompare(b.code) || a.name.localeCompare(b.name))
    .map((r) => ({
      ...r,
      inText: formatMilliYuan(r.inMilli),
      outText: formatMilliYuan(r.outMilli),
      endText: formatMilliYuan(r.endMilli),
      qtyText: formatMilliQty(r.qtyMilli),
    }));

  const byDateDesc = (a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no);
  const costTypes = ['sales', 'dept_issue', 'stocktake_loss', 'purchase_return'];
  const costLabels = {
    sales: '商品销售', dept_issue: '部门领用', stocktake_loss: '库存盘亏', purchase_return: '采购退货',
  };
  const costCards = inRangeDocs
    .filter((d) => costTypes.includes(d.type))
    .sort(byDateDesc)
    .map((d) => ({
      id: d.id, no: d.no, date: d.date,
      typeLabel: costLabels[d.type] || '出库',
      totalQtyMilli: d.totalQtyMilli,
      costMilli: d.totalCostMilli,
      qtyText: formatMilliQty(d.totalQtyMilli),
      costText: formatMilliYuan(d.totalCostMilli),
    }));

  const salesCards = inRangeDocs
    .filter((d) => d.type === 'sales')
    .sort(byDateDesc)
    .map((d) => ({
      id: d.id, no: d.no, date: d.date,
      totalAmountMilli: d.totalAmountMilli,
      costMilli: d.totalCostMilli,
      grossMilli: d.totalAmountMilli - d.totalCostMilli,
      grossRate: d.totalAmountMilli > 0 ? ((d.totalAmountMilli - d.totalCostMilli) / d.totalAmountMilli) * 100 : null,
      amountText: formatMilliYuan(d.totalAmountMilli),
      costText: formatMilliYuan(d.totalCostMilli),
      grossText: formatMilliYuan(d.totalAmountMilli - d.totalCostMilli),
      grossRateText: d.totalAmountMilli > 0
        ? (((d.totalAmountMilli - d.totalCostMilli) / d.totalAmountMilli) * 100).toFixed(1) + '%'
        : '--',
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
      salesText: formatMilliYuan(salesMilli),
      costText: formatMilliYuan(costCards.reduce((s, d) => s + d.costMilli, 0)),
      grossText: formatMilliYuan(grossMilli),
      grossRateText: salesMilli > 0 ? ((grossMilli / salesMilli) * 100).toFixed(1) + '%' : '--',
    },
  };
}

function buildStockData(state, filter) {
  return buildMobileStockData(state, filter);
}

function buildReportData(state, range, now) {
  return buildMobileReportData({
    docs: state.documents,
    docItems: state.docItems,
    products: state.products,
    batches: state.batches,
  }, range, now);
}

module.exports = {
  REPORT_RANGES,
  localDateStr,
  inReportRange,
  buildMobileStockData,
  buildMobileReportData,
  buildStockData,
  buildReportData,
};
