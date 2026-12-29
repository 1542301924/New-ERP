import { db, newId, nowIso } from './database';
import { recordCreate } from '../sync/capture';
import { MILLI_PER_UNIT, multiplyMilliYuan } from './money';
import type {
  DocumentType,
  MilliQty,
  MilliYuan,
  Product,
  StockBatch,
  StockFlow,
} from './types';

/** 加权平均模式下，同一商品在同一仓库只保留一条成本池批次 */
export const AVG_BATCH_NO = 'AVG';

export interface BatchSnapshot {
  id: string;
  batchNo: string;
  qtyMilli: MilliQty;
  costPriceMilli: MilliYuan;
  inboundDate: string;
}

export interface Allocation {
  batchId: string;
  batchNo: string;
  qtyMilli: MilliQty;
  costPriceMilli: MilliYuan;
  amountMilli: MilliYuan;
}

/** 平均单位成本：总金额（毫）÷ 总数量（件）→ 毫/件 */
export function averageCost(amountMilli: MilliYuan, qtyMilli: MilliQty): MilliYuan {
  if (qtyMilli <= 0) return 0;
  return Math.round((amountMilli * MILLI_PER_UNIT) / qtyMilli);
}

/** 加权平均合并：数量求和，成本按金额加权 */
export function mergeWeighted(batches: BatchSnapshot[]): BatchSnapshot | null {
  const alive = batches.filter((b) => b.qtyMilli > 0);
  if (alive.length === 0) return null;
  const qtyMilli = alive.reduce((sum, b) => sum + b.qtyMilli, 0);
  const amountMilli = alive.reduce((sum, b) => sum + multiplyMilliYuan(b.costPriceMilli, b.qtyMilli), 0);
  const oldest = [...alive].sort((a, b) => a.inboundDate.localeCompare(b.inboundDate))[0];
  return {
    id: oldest.id,
    batchNo: AVG_BATCH_NO,
    qtyMilli,
    costPriceMilli: averageCost(amountMilli, qtyMilli),
    inboundDate: oldest.inboundDate,
  };
}

/** 入库后批次的数量与成本（移动加权平均 / FIFO 同批合并） */
export function planInboundBatch(
  existing: BatchSnapshot | null,
  inQtyMilli: MilliQty,
  inPriceMilli: MilliYuan,
  method: Product['costMethod'],
): { qtyMilli: MilliQty; costPriceMilli: MilliYuan } {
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
  // FIFO：批次号相同视为同一批，金额差异按加权平均归并
  return { qtyMilli: newQty, costPriceMilli: mergedCost };
}

/**
 * 出库扣减计划：按入库日期先进先出扣减批次；
 * 库存不足直接抛错，保证「禁止负库存」（Q1.3-B）。
 */
export function planOutbound(
  batches: BatchSnapshot[],
  qtyMilli: MilliQty,
  method: Product['costMethod'],
): { allocations: Allocation[]; costAmountMilli: MilliYuan } {
  if (!Number.isFinite(qtyMilli) || qtyMilli <= 0) throw new Error('出库数量必须大于 0');
  const available = batches.reduce((sum, b) => sum + Math.max(0, b.qtyMilli), 0);
  if (available < qtyMilli) {
    const shortage = qtyMilli - available;
    throw new Error(`库存不足，可用 ${available / 1000}，还差 ${shortage / 1000}，禁止负库存`);
  }
  const sorted = [...batches]
    .filter((b) => b.qtyMilli > 0)
    .sort((a, b) => a.inboundDate.localeCompare(b.inboundDate) || a.id.localeCompare(b.id));
  const allocations: Allocation[] = [];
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
    // 加权平均模式下已归集为单一成本池，这里仅作防御
    const avg = averageCost(costAmountMilli, qtyMilli);
    for (const item of allocations) item.costPriceMilli = avg;
    costAmountMilli = multiplyMilliYuan(avg, qtyMilli);
  }
  return { allocations, costAmountMilli };
}

/** 取某商品在某仓库的全部批次快照 */
export async function loadBatches(
  accountId: string,
  warehouseId: string,
  productId: string,
): Promise<BatchSnapshot[]> {
  const rows = await db.stockBatches
    .where('[accountId+productId+warehouseId]')
    .equals([accountId, productId, warehouseId])
    .toArray();
  return rows.map((b) => ({
    id: b.id,
    batchNo: b.batchNo,
    qtyMilli: b.qtyMilli,
    costPriceMilli: b.costPriceMilli,
    inboundDate: b.inboundDate,
  }));
}

/**
 * 加权平均归集：把同一商品同一仓库的多个批次合并为一条成本池批次，
 * 并把指向被合并批次的流水改指向主批次，保证撤销回滚可追溯。
 */
export async function consolidateWeighted(
  accountId: string,
  warehouseId: string,
  productId: string,
): Promise<BatchSnapshot | null> {
  const rows = await db.stockBatches
    .where('[accountId+productId+warehouseId]')
    .equals([accountId, productId, warehouseId])
    .toArray();
  const snapshots: BatchSnapshot[] = rows.map((b) => ({
    id: b.id, batchNo: b.batchNo, qtyMilli: b.qtyMilli,
    costPriceMilli: b.costPriceMilli, inboundDate: b.inboundDate,
  }));
  if (snapshots.length <= 1) {
    const only = snapshots[0];
    return only ? { ...only, batchNo: only.batchNo === AVG_BATCH_NO ? AVG_BATCH_NO : only.batchNo } : null;
  }
  const merged = mergeWeighted(snapshots);
  if (!merged) return null;
  const ts = nowIso();
  await db.stockBatches.update(merged.id, {
    batchNo: AVG_BATCH_NO,
    qtyMilli: merged.qtyMilli,
    costPriceMilli: merged.costPriceMilli,
    updatedAt: ts,
  });
  const others = snapshots.filter((b) => b.id !== merged.id).map((b) => b.id);
  if (others.length > 0) {
    await db.stockBatches.bulkDelete(others);
    const flows = await db.stockFlows
      .where('productId').equals(productId)
      .filter((f) => f.accountId === accountId && f.warehouseId === warehouseId && others.includes(f.batchId))
      .toArray();
    for (const flow of flows) {
      await db.stockFlows.update(flow.id, { batchId: merged.id, updatedAt: ts });
    }
  }
  return merged;
}

export interface PostInboundParams {
  accountId: string;
  warehouseId: string;
  productId: string;
  batchNo: string;
  qtyMilli: MilliQty;
  priceMilli: MilliYuan;
  date: string;
  method: Product['costMethod'];
  docType: DocumentType;
  docId: string;
  docNo: string;
  remark: string;
  isOpening?: boolean;
}

/** 入库过账：写入批次与库存流水，返回结转后的单位成本 */
export async function postInbound(params: PostInboundParams): Promise<{ batchId: string; costPriceMilli: MilliYuan }> {
  const {
    accountId, warehouseId, productId, qtyMilli, priceMilli, date, method,
    docType, docId, docNo, remark, isOpening = false,
  } = params;
  if (qtyMilli <= 0) throw new Error('入库数量必须大于 0');
  const ts = nowIso();

  let existing: BatchSnapshot | null = null;
  if (method === 'weighted_average') {
    existing = await consolidateWeighted(accountId, warehouseId, productId);
  } else {
    const rows = await loadBatches(accountId, warehouseId, productId);
    existing = rows.find((b) => b.batchNo === params.batchNo) ?? null;
  }

  const planned = planInboundBatch(existing, qtyMilli, priceMilli, method);
  const batchNo = method === 'weighted_average' ? AVG_BATCH_NO : params.batchNo;

  let batchId = existing?.id ?? '';
  if (existing) {
    await db.stockBatches.update(existing.id, {
      qtyMilli: planned.qtyMilli,
      costPriceMilli: planned.costPriceMilli,
      batchNo,
      updatedAt: ts,
    });
  } else {
    batchId = newId();
    const batch: StockBatch = {
      id: batchId, accountId, warehouseId, productId, batchNo,
      inboundDate: date, qtyMilli: planned.qtyMilli, costPriceMilli: planned.costPriceMilli,
      isOpening, createdAt: ts, updatedAt: ts,
    };
    await db.stockBatches.put(batch);
  }

  const flow: StockFlow = {
    id: newId(), accountId, warehouseId, productId, batchNo, batchId,
    docType, docId, docNo, qtyDeltaMilli: qtyMilli,
    amountDeltaMilli: multiplyMilliYuan(priceMilli, qtyMilli),
    costPriceMilli: priceMilli,
    prevCostPriceMilli: existing?.costPriceMilli ?? 0,
    isOpening, remark, createdAt: ts, updatedAt: ts,
  };
  await db.stockFlows.put(flow);
  await recordCreate(accountId, 'stockFlows', flow.id, flow as unknown as Record<string, unknown>);
  return { batchId, costPriceMilli: planned.costPriceMilli };
}

export interface PostOutboundParams {
  accountId: string;
  warehouseId: string;
  productId: string;
  qtyMilli: MilliQty;
  method: Product['costMethod'];
  docType: DocumentType;
  docId: string;
  docNo: string;
  remark: string;
  batchNo?: string;
}

/** 出库过账：扣减批次并结转成本，返回成本金额 */
export async function postOutbound(params: PostOutboundParams): Promise<{ costAmountMilli: MilliYuan; allocations: Allocation[] }> {
  const {
    accountId, warehouseId, productId, qtyMilli, method,
    docType, docId, docNo, remark, batchNo,
  } = params;
  if (qtyMilli <= 0) throw new Error('出库数量必须大于 0');
  const ts = nowIso();

  let batches = await loadBatches(accountId, warehouseId, productId);
  if (method === 'weighted_average') {
    await consolidateWeighted(accountId, warehouseId, productId);
    batches = await loadBatches(accountId, warehouseId, productId);
  } else if (batchNo) {
    const filtered = batches.filter((b) => b.batchNo === batchNo);
    if (filtered.length > 0) batches = filtered;
  }

  const { allocations, costAmountMilli } = planOutbound(batches, qtyMilli, method);
  for (const item of allocations) {
    const batch = await db.stockBatches.get(item.batchId);
    if (!batch) throw new Error('库存批次不存在，无法出库');
    await db.stockBatches.update(batch.id, {
      qtyMilli: batch.qtyMilli - item.qtyMilli,
      updatedAt: ts,
    });
    const flow: StockFlow = {
      id: newId(), accountId, warehouseId, productId, batchNo: item.batchNo, batchId: item.batchId,
      docType, docId, docNo, qtyDeltaMilli: -item.qtyMilli,
      amountDeltaMilli: -item.amountMilli,
      costPriceMilli: item.costPriceMilli,
      prevCostPriceMilli: item.costPriceMilli,
      isOpening: false, remark, createdAt: ts, updatedAt: ts,
    };
    await db.stockFlows.put(flow);
    await recordCreate(accountId, 'stockFlows', flow.id, flow as unknown as Record<string, unknown>);
  }
  return { costAmountMilli, allocations };
}

/**
 * 撤销回滚：按单据的库存流水逐条反向冲销。
 * 规则：只有当某批次最后一条流水属于本单据时才允许作废，避免成本链被破坏。
 */
export async function reverseDocumentStock(docId: string): Promise<void> {
  const ts = nowIso();
  const flows = (await db.stockFlows.where('docId').equals(docId).toArray())
    .filter((f) => !f.remark.includes('作废回滚'))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  for (const flow of flows) {
    const batchFlows = (await db.stockFlows.where('batchId').equals(flow.batchId).toArray())
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const latest = batchFlows[batchFlows.length - 1];
    if (!latest || latest.id !== flow.id) {
      throw new Error('该商品批次已有后续单据，无法作废本单');
    }
    const batch = await db.stockBatches.get(flow.batchId);
    if (batch) {
      await db.stockBatches.update(batch.id, {
        qtyMilli: batch.qtyMilli - flow.qtyDeltaMilli,
        costPriceMilli: flow.prevCostPriceMilli,
        updatedAt: ts,
      });
    }
    const reverse: StockFlow = {
      id: newId(), accountId: flow.accountId, warehouseId: flow.warehouseId, productId: flow.productId,
      batchNo: flow.batchNo, batchId: flow.batchId, docType: flow.docType, docId: flow.docId, docNo: flow.docNo,
      qtyDeltaMilli: -flow.qtyDeltaMilli,
      amountDeltaMilli: -flow.amountDeltaMilli,
      costPriceMilli: flow.costPriceMilli,
      prevCostPriceMilli: flow.prevCostPriceMilli,
      isOpening: flow.isOpening,
      remark: `作废回滚：${flow.docNo}`,
      createdAt: ts, updatedAt: ts,
    };
    await db.stockFlows.put(reverse);
    await recordCreate(flow.accountId, 'stockFlows', reverse.id, reverse as unknown as Record<string, unknown>);
  }
}

/** 单个商品在某仓库的可用结存 */
export async function getAvailableQty(
  accountId: string,
  warehouseId: string,
  productId: string,
): Promise<MilliQty> {
  const rows = await loadBatches(accountId, warehouseId, productId);
  return rows.reduce((sum, b) => sum + Math.max(0, b.qtyMilli), 0);
}
