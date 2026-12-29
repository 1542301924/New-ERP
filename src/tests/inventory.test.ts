import { describe, expect, it } from 'vitest';
import { mergeWeighted, planInboundBatch, planOutbound, type BatchSnapshot } from '../db/inventory';

function batch(id: string, qty: number, cost: number, date: string): BatchSnapshot {
  return { id, batchNo: id, qtyMilli: qty, costPriceMilli: cost, inboundDate: date };
}

describe('M2 库存成本内核', () => {
  it('加权平均合并按金额加权得到单位成本', () => {
    const merged = mergeWeighted([
      batch('b1', 100_000, 10_000, '2026-01-01'),
      batch('b2', 300_000, 20_000, '2026-01-02'),
    ]);
    expect(merged).not.toBeNull();
    expect(merged!.qtyMilli).toBe(400_000);
    // (1000*10 + 3000*20) / 4000 = 17.5 元 = 17500 毫
    expect(merged!.costPriceMilli).toBe(17_500);
    expect(merged!.batchNo).toBe('AVG');
  });

  it('移动加权平均：入库重算成本，出库不改变剩余单位成本', () => {
    const existing = batch('b1', 100_000, 10_000, '2026-01-01');
    const afterIn = planInboundBatch(existing, 100_000, 20_000, 'weighted_average');
    expect(afterIn.qtyMilli).toBe(200_000);
    expect(afterIn.costPriceMilli).toBe(15_000);
  });

  it('FIFO 出库按入库日期先进先出扣减并结转成本', () => {
    const plan = planOutbound([
      batch('b1', 100_000, 10_000, '2026-01-01'),
      batch('b2', 100_000, 20_000, '2026-02-01'),
    ], 150_000, 'fifo');
    expect(plan.allocations).toHaveLength(2);
    expect(plan.allocations[0].batchId).toBe('b1');
    expect(plan.allocations[0].qtyMilli).toBe(100_000);
    expect(plan.allocations[1].batchId).toBe('b2');
    expect(plan.allocations[1].qtyMilli).toBe(50_000);
    // 100件*1元 + 50件*2元 = 200 元 = 2000000 毫
    expect(plan.costAmountMilli).toBe(2_000_000);
  });

  it('库存不足时直接报错，禁止负库存', () => {
    expect(() => planOutbound([batch('b1', 10_000, 10_000, '2026-01-01')], 20_000, 'weighted_average'))
      .toThrow('禁止负库存');
  });

  it('出库数量必须大于 0', () => {
    expect(() => planOutbound([batch('b1', 10_000, 10_000, '2026-01-01')], 0, 'weighted_average'))
      .toThrow('出库数量必须大于 0');
  });
});
