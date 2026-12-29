/**
 * 库存批次核算纯函数：口径移植自桌面端 src/db/inventory.ts。
 * 金额毫整数、数量毫件；加权平均归集为单一成本池，出库按入库日期 FIFO 扣减；禁止负库存。
 */
const { multiplyMilliYuan, MILLI_PER_UNIT } = require('./money');

const AVG_BATCH_NO = 'AVG';

function averageCost(amountMilli, qtyMilli) {
  if (qtyMilli <= 0) return 0;
  return Math.round((amountMilli * MILLI_PER_UNIT) / qtyMilli);
}

function mergeWeighted(batches) {
  const alive = batches.filter((b) => b.qtyMilli > 0);
  if (alive.length === 0) return null;
  const qtyMilli = alive.reduce((sum, b) => sum + b.qtyMilli, 0);
  const amountMilli = alive.reduce(
    (sum, b) => sum + multiplyMilliYuan(b.costPriceMilli, b.qtyMilli), 0,
  );
  const oldest = [...alive].sort((a, b) => a.inboundDate.localeCompare(b.inboundDate))[0];
  return {
    id: oldest.id,
    batchNo: AVG_BATCH_NO,
    qtyMilli,
    costPriceMilli: averageCost(amountMilli, qtyMilli),
    inboundDate: oldest.inboundDate,
  };
}

function planInboundBatch(existing, inQtyMilli, inPriceMilli, method) {
  if (inQtyMilli <= 0) throw new Error('入库数量必须大于 0');
  if (!existing || existing.qtyMilli <= 0) {
    return { qtyMilli: inQtyMilli, costPriceMilli: inPriceMilli };
  }
  const newQty = existing.qtyMilli + inQtyMilli;
  const newAmount = multiplyMilliYuan(existing.costPriceMilli, existing.qtyMilli)
    + multiplyMilliYuan(inPriceMilli, inQtyMilli);
  const mergedCost = averageCost(newAmount, newQty);
  if (method === 'weighted_average') {
    return { qtyMilli: newQty, costPriceMilli: mergedCost };
  }
  // FIFO：同批次号视为同一批，金额差异按加权平均归并
  return { qtyMilli: newQty, costPriceMilli: mergedCost };
}

function planOutbound(batches, qtyMilli, method) {
  if (!Number.isFinite(qtyMilli) || qtyMilli <= 0) throw new Error('出库数量必须大于 0');
  const available = batches.reduce((sum, b) => sum + Math.max(0, b.qtyMilli), 0);
  if (available < qtyMilli) {
    const shortage = qtyMilli - available;
    throw new Error('库存不足，可用 ' + (available / 1000) + '，还差 ' + (shortage / 1000) + '，禁止负库存');
  }
  const sorted = [...batches]
    .filter((b) => b.qtyMilli > 0)
    .sort((a, b) => a.inboundDate.localeCompare(b.inboundDate) || a.id.localeCompare(b.id));
  const allocations = [];
  let remain = qtyMilli;
  let costAmountMilli = 0;
  for (const batch of sorted) {
    if (remain <= 0) break;
    const take = Math.min(batch.qtyMilli, remain);
    const amountMilli = multiplyMilliYuan(batch.costPriceMilli, take);
    allocations.push({
      batchId: batch.id,
      batchNo: batch.batchNo,
      qtyMilli: take,
      costPriceMilli: batch.costPriceMilli,
      amountMilli,
    });
    costAmountMilli += amountMilli;
    remain -= take;
  }
  if (method === 'weighted_average' && allocations.length > 1) {
    const avg = averageCost(costAmountMilli, qtyMilli);
    for (const item of allocations) item.costPriceMilli = avg;
    costAmountMilli = multiplyMilliYuan(avg, qtyMilli);
  }
  return { allocations, costAmountMilli };
}

function getBatches(state, warehouseId, productId) {
  return state.batches.filter(
    (b) => b.warehouseId === warehouseId && b.productId === productId && b.qtyMilli > 0,
  );
}

function getAvailableQty(state, warehouseId, productId) {
  return getBatches(state, warehouseId, productId).reduce((s, b) => s + b.qtyMilli, 0);
}

/** 入库过账：更新加权平均成本池或 FIFO 同号批次，并追加库存流水 */
function postInbound(state, params) {
  const {
    nextId, now, warehouseId, productId, qtyMilli, priceMilli, date,
    method, docType, docId, docNo, remark, batchNo,
  } = params;
  if (qtyMilli <= 0) throw new Error('入库数量必须大于 0');
  const existing = method === 'weighted_average'
    ? mergeWeighted(getBatches(state, warehouseId, productId))
    : (getBatches(state, warehouseId, productId).find((b) => b.batchNo === batchNo) || null);
  const planned = planInboundBatch(existing, qtyMilli, priceMilli, method);
  const targetBatchNo = method === 'weighted_average' ? AVG_BATCH_NO : (batchNo || 'B' + date.replace(/-/g, ''));

  let batchId;
  if (existing) {
    batchId = existing.id;
    const batch = state.batches.find((b) => b.id === existing.id);
    if (batch) {
      batch.qtyMilli = planned.qtyMilli;
      batch.costPriceMilli = planned.costPriceMilli;
      batch.batchNo = targetBatchNo;
      batch.updatedAt = now;
    }
  } else {
    batchId = nextId('batch');
    state.batches.push({
      id: batchId,
      warehouseId,
      productId,
      batchNo: targetBatchNo,
      inboundDate: date,
      qtyMilli: planned.qtyMilli,
      costPriceMilli: planned.costPriceMilli,
      createdAt: now,
      updatedAt: now,
    });
  }

  state.flows.push({
    id: nextId('flow'),
    warehouseId,
    productId,
    batchNo: targetBatchNo,
    batchId,
    docType,
    docId,
    docNo,
    qtyDeltaMilli: qtyMilli,
    amountDeltaMilli: multiplyMilliYuan(priceMilli, qtyMilli),
    costPriceMilli: priceMilli,
    prevCostPriceMilli: existing ? existing.costPriceMilli : 0,
    remark: remark || '',
    createdAt: now,
  });
  return { batchId, costPriceMilli: planned.costPriceMilli };
}

/** 出库过账：FIFO 扣减批次并结转成本，写入负向流水 */
function postOutbound(state, params) {
  const {
    nextId, now, warehouseId, productId, qtyMilli, method,
    docType, docId, docNo, remark, batchNo,
  } = params;
  let batches = getBatches(state, warehouseId, productId);
  if (method === 'fifo' && batchNo) {
    const filtered = batches.filter((b) => b.batchNo === batchNo);
    if (filtered.length > 0) batches = filtered;
  }
  const { allocations, costAmountMilli } = planOutbound(batches, qtyMilli, method);
  for (const item of allocations) {
    const batch = state.batches.find((b) => b.id === item.batchId);
    if (!batch) throw new Error('库存批次不存在，无法出库');
    batch.qtyMilli -= item.qtyMilli;
    batch.updatedAt = now;
    state.flows.push({
      id: nextId('flow'),
      warehouseId,
      productId,
      batchNo: item.batchNo,
      batchId: item.batchId,
      docType,
      docId,
      docNo,
      qtyDeltaMilli: -item.qtyMilli,
      amountDeltaMilli: -item.amountMilli,
      costPriceMilli: item.costPriceMilli,
      prevCostPriceMilli: item.costPriceMilli,
      remark: remark || '',
      createdAt: now,
    });
  }
  return { allocations, costAmountMilli };
}

/** 作废回滚：仅当某批次最后一条流水属于本单据时允许冲销，避免破坏成本链 */
function reverseDocumentStock(state, docId, nextId, now) {
  const flows = state.flows
    .filter((f) => f.docId === docId && !f.remark.includes('作废回滚'))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  for (const flow of flows) {
    const batchFlows = state.flows
      .filter((f) => f.batchId === flow.batchId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    const latest = batchFlows[batchFlows.length - 1];
    if (!latest || latest.id !== flow.id) {
      throw new Error('该商品批次已有后续单据，无法作废本单');
    }
    const batch = state.batches.find((b) => b.id === flow.batchId);
    if (batch) {
      batch.qtyMilli -= flow.qtyDeltaMilli;
      batch.costPriceMilli = flow.prevCostPriceMilli;
      batch.updatedAt = now;
    }
    state.flows.push({
      id: nextId('flow'),
      warehouseId: flow.warehouseId,
      productId: flow.productId,
      batchNo: flow.batchNo,
      batchId: flow.batchId,
      docType: flow.docType,
      docId: flow.docId,
      docNo: flow.docNo,
      qtyDeltaMilli: -flow.qtyDeltaMilli,
      amountDeltaMilli: -flow.amountDeltaMilli,
      costPriceMilli: flow.costPriceMilli,
      prevCostPriceMilli: flow.prevCostPriceMilli,
      remark: '作废回滚：' + flow.docNo,
      createdAt: now,
    });
  }
}

module.exports = {
  AVG_BATCH_NO,
  averageCost,
  mergeWeighted,
  planInboundBatch,
  planOutbound,
  getBatches,
  getAvailableQty,
  postInbound,
  postOutbound,
  reverseDocumentStock,
};
