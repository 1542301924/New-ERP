/**
 * 局域网同步 · 库存事务流水重放
 *
 * 冻结规格：Q6.2-B「库存变更以事务流水重放」。
 *
 * 核心思想：
 * - stockFlows（库存流水）是**事实表**，多端并集合并，不做字段覆盖。
 * - stockBatches（库存批次）是**派生表**，不同步，每端根据本地全量流水重放得出。
 * - 这样保证：无论多端如何并发开单，只要流水集合相同，结存就一定相同。
 *
 * 重放规则（严格对齐 M2 的库存内核语义）：
 * - 入库流水（qtyDelta > 0）：批次数量增加，成本按加权平均或 FIFO 归并
 * - 出库流水（qtyDelta < 0）：批次数量减少，命中批次由流水的 batchId 精确指定
 * - 作废回滚流水：与原流水数量抵消，不重复扣减
 * - 加权平均模式：同一商品同一仓库合并为单一成本池
 */

import type { MilliQty, MilliYuan, StockBatch, StockFlow } from '../db/types';
import { AVG_BATCH_NO } from '../db/inventory';

/** 重放输入：某商品某仓库的全量流水 + 商品成本方法 */
export interface ReplayInput {
  accountId: string;
  warehouseId: string;
  productId: string;
  costMethod: 'weighted_average' | 'fifo';
  flows: StockFlow[];
}

/** 重放输出：批次列表 */
export interface ReplayOutput {
  batches: StockBatch[];
  /** 结存数量（毫件） */
  totalQtyMilli: MilliQty;
  /** 结存成本（毫） */
  totalCostMilli: MilliYuan;
}

/** 流水是否属于作废回滚 */
export function isReversalFlow(flow: StockFlow): boolean {
  return flow.remark.includes('作废回滚');
}

/**
 * 从全量流水重放批次状态。
 *
 * 注意：这里不做「禁止负库存」校验——重放是忠实还原历史，
 * 若出现负数说明两端流水顺序不同，需要人工介入，调用方负责提示。
 */
export function replayStockBatches(input: ReplayInput): ReplayOutput {
  const { warehouseId, productId, costMethod, flows } = input;

  // 按时间 + id 稳定排序，保证重放确定性
  const ordered = [...flows].sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  );

  /** 批次工作区：batchId → 批次 */
  const work = new Map<string, {
    id: string;
    batchNo: string;
    qtyMilli: MilliQty;
    costPriceMilli: MilliYuan;
    inboundDate: string;
    isOpening: boolean;
  }>();

  /** 加权平均模式下的成本池 */
  const pool = {
    id: '',
    qtyMilli: 0 as MilliQty,
    costPriceMilli: 0 as MilliYuan,
    inboundDate: '',
  };
  let poolUsed = false;

  const ensurePool = (): void => {
    if (poolUsed) return;
    poolUsed = true;
    // 找到最早的批次作为成本池载体
    const first = ordered.find((f) => f.qtyDeltaMilli > 0);
    pool.id = first?.batchId ?? `replay-pool-${productId}`;
    pool.inboundDate = first?.createdAt ?? new Date().toISOString();
  };

  for (const flow of ordered) {
    const isInbound = flow.qtyDeltaMilli > 0;

    if (costMethod === 'weighted_average') {
      ensurePool();
      if (isInbound) {
        // 加权平均：数量求和，金额加权
        const amount = Math.round(
          (pool.costPriceMilli * pool.qtyMilli + flow.costPriceMilli * flow.qtyDeltaMilli) / 1000,
        );
        pool.qtyMilli += flow.qtyDeltaMilli;
        pool.costPriceMilli = pool.qtyMilli > 0 ? Math.round((amount * 1000) / pool.qtyMilli) : 0;
        work.set(pool.id, {
          id: pool.id,
          batchNo: AVG_BATCH_NO,
          qtyMilli: pool.qtyMilli,
          costPriceMilli: pool.costPriceMilli,
          inboundDate: pool.inboundDate,
          isOpening: flow.isOpening,
        });
      } else {
        // 出库：冲减成本池数量，成本不变（加权平均口径）
        pool.qtyMilli += flow.qtyDeltaMilli;
        if (pool.qtyMilli <= 0) {
          pool.qtyMilli = 0;
          pool.costPriceMilli = 0;
        }
        const existing = work.get(pool.id);
        work.set(pool.id, {
          id: pool.id,
          batchNo: AVG_BATCH_NO,
          qtyMilli: pool.qtyMilli,
          costPriceMilli: pool.costPriceMilli,
          inboundDate: pool.inboundDate,
          isOpening: existing?.isOpening ?? flow.isOpening,
        });
      }
      continue;
    }

    // FIFO：按 batchId 精确处理
    const batchId = flow.batchId || `replay-${flow.batchNo || 'default'}`;
    const existing = work.get(batchId);
    if (isInbound) {
      if (existing) {
        // 同批次再次入库：加权平均归并（与 M2 planInboundBatch 一致）
        const amount = Math.round(
          (existing.costPriceMilli * existing.qtyMilli + flow.costPriceMilli * flow.qtyDeltaMilli) / 1000,
        );
        const qty = existing.qtyMilli + flow.qtyDeltaMilli;
        work.set(batchId, {
          id: batchId,
          batchNo: flow.batchNo,
          qtyMilli: qty,
          costPriceMilli: qty > 0 ? Math.round((amount * 1000) / qty) : 0,
          inboundDate: existing.inboundDate,
          isOpening: existing.isOpening,
        });
      } else {
        work.set(batchId, {
          id: batchId,
          batchNo: flow.batchNo,
          qtyMilli: flow.qtyDeltaMilli,
          costPriceMilli: flow.costPriceMilli,
          inboundDate: flow.createdAt,
          isOpening: flow.isOpening,
        });
      }
    } else {
      // 出库或回滚：数量累加（回滚为正，自动抵消）
      const qty = (existing?.qtyMilli ?? 0) + flow.qtyDeltaMilli;
      work.set(batchId, {
        id: batchId,
        batchNo: flow.batchNo,
        qtyMilli: qty,
        costPriceMilli: existing?.costPriceMilli ?? flow.costPriceMilli,
        inboundDate: existing?.inboundDate ?? flow.createdAt,
        isOpening: existing?.isOpening ?? flow.isOpening,
      });
    }
  }

  // 清理数量归零的批次
  const batches: StockBatch[] = [];
  for (const item of work.values()) {
    if (item.qtyMilli <= 0) continue;
    batches.push({
      id: item.id,
      accountId: input.accountId,
      warehouseId,
      productId,
      batchNo: item.batchNo,
      inboundDate: item.inboundDate,
      qtyMilli: item.qtyMilli,
      costPriceMilli: item.costPriceMilli,
      isOpening: item.isOpening,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  }
  batches.sort((a, b) => a.inboundDate.localeCompare(b.inboundDate) || a.id.localeCompare(b.id));

  const totalQtyMilli = batches.reduce((sum, b) => sum + b.qtyMilli, 0);
  const totalCostMilli = batches.reduce(
    (sum, b) => sum + Math.round((b.costPriceMilli * b.qtyMilli) / 1000),
    0,
  );

  return { batches, totalQtyMilli, totalCostMilli };
}

/**
 * 判断某条流水是否为「回滚流水」（原单据作废时生成）。
 */
export function isRollbackFlow(flow: StockFlow): boolean {
  return isReversalFlow(flow);
}
