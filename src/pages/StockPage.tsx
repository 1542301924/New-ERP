import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box, Button, Chip, MenuItem, Table, TableBody, TableCell, TableContainer, TableHead, TableRow,
  TextField, Typography,
} from '@mui/material';
import { db } from '../db/database';
import { formatMilliQty, formatMilliYuan, multiplyMilliYuan } from '../db/money';
import { listByAccount } from '../db/repositories/masterData';
import type { Operator, Product, StockBatch, StockFlow, Warehouse } from '../db/types';

interface Props {
  operator: Operator;
  onNotify: (text: string) => void;
  onOpenStocktake: (kind: 'stocktake_surplus' | 'stocktake_loss') => void;
}

interface StockRow {
  productId: string;
  code: string;
  name: string;
  spec: string;
  unit: string;
  warehouseName: string;
  batchNo: string;
  inboundDate: string;
  qtyMilli: number;
  costPriceMilli: number;
  amountMilli: number;
  minStockMilli: number;
}

/** 库存管理：结存明细、库存报警与出入库流水追溯 */
export default function StockPage({ operator, onNotify, onOpenStocktake }: Props) {
  const accountId = operator.accountId;
  const [rows, setRows] = useState<StockRow[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [warehouseId, setWarehouseId] = useState('');
  const [keyword, setKeyword] = useState('');
  const [tab, setTab] = useState(0);
  const [flows, setFlows] = useState<StockFlow[]>([]);
  const [revision, setRevision] = useState(0);

  const refresh = useCallback(() => setRevision((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [prods, whs, batches, flowRows] = await Promise.all([
        listByAccount<Product>(db.products, accountId),
        listByAccount<Warehouse>(db.warehouses, accountId),
        listByAccount<StockBatch>(db.stockBatches, accountId),
        listByAccount<StockFlow>(db.stockFlows, accountId),
      ]);
      if (cancelled) return;
      setProducts(prods);
      setWarehouses(whs);
      const productById = new Map(prods.map((p) => [p.id, p]));
      const whById = new Map(whs.map((w) => [w.id, w.name]));
      setRows(batches.map((b) => {
        const product = productById.get(b.productId);
        return {
          productId: b.productId,
          code: product?.code ?? '',
          name: product?.name ?? '',
          spec: product?.spec ?? '',
          unit: product?.unit ?? '',
          warehouseName: whById.get(b.warehouseId) ?? '',
          batchNo: b.batchNo,
          inboundDate: b.inboundDate,
          qtyMilli: b.qtyMilli,
          costPriceMilli: b.costPriceMilli,
          amountMilli: multiplyMilliYuan(b.costPriceMilli, b.qtyMilli),
          minStockMilli: product?.minStockMilli ?? 0,
        };
      }).sort((a, b) => a.code.localeCompare(b.code) || a.batchNo.localeCompare(b.batchNo)));
      setFlows(flowRows.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 200));
    })();
    return () => { cancelled = true; };
  }, [accountId, revision]);

  const filtered = useMemo(() => {
    const k = keyword.trim().toLowerCase();
    return rows.filter((r) => {
      if (warehouseId && r.warehouseName !== warehouses.find((w) => w.id === warehouseId)?.name) return false;
      if (!k) return true;
      return [r.code, r.name, r.spec, r.batchNo].some((v) => v.toLowerCase().includes(k));
    });
  }, [rows, keyword, warehouseId, warehouses]);

  /** 按商品汇总的结存（用于库存报警） */
  const summary = useMemo(() => {
    const map = new Map<string, { name: string; code: string; qtyMilli: number; amountMilli: number; minStockMilli: number }>();
    for (const row of filtered) {
      const current = map.get(row.productId) ?? {
        name: row.name, code: row.code, qtyMilli: 0, amountMilli: 0, minStockMilli: row.minStockMilli,
      };
      current.qtyMilli += row.qtyMilli;
      current.amountMilli += row.amountMilli;
      map.set(row.productId, current);
    }
    return [...map.entries()];
  }, [filtered]);

  const alarmRows = useMemo(
    () => summary.filter(([, v]) => v.minStockMilli > 0 && v.qtyMilli < v.minStockMilli),
    [summary],
  );
  const totalValue = useMemo(() => summary.reduce((sum, [, v]) => sum + v.amountMilli, 0), [summary]);
  const totalQty = useMemo(() => summary.reduce((sum, [, v]) => sum + v.qtyMilli, 0), [summary]);

  return (
    <Box>
      <Box className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <Box>
          <Typography sx={{ fontSize: 22, fontWeight: 600 }}>库存管理</Typography>
          <Typography sx={{ fontSize: 13, color: 'text.secondary', mt: 0.3 }}>
            结存明细 · 库存报警 · 出入库流水追溯
          </Typography>
        </Box>
        <Box className="flex items-center gap-2">
          <Button size="small" variant="outlined" onClick={() => { refresh(); onNotify('库存数据已刷新'); }}>刷新</Button>
          <Button size="small" variant="outlined" onClick={() => onOpenStocktake('stocktake_surplus')}>盘盈单</Button>
          <Button size="small" variant="outlined" onClick={() => onOpenStocktake('stocktake_loss')}>盘亏单</Button>
        </Box>
      </Box>

      <Box className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        <Box className="chat-panel p-4">
          <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>商品种类</Typography>
          <Typography sx={{ fontSize: 22, fontWeight: 600 }}>{summary.length}</Typography>
        </Box>
        <Box className="chat-panel p-4">
          <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>结存总数量</Typography>
          <Typography sx={{ fontSize: 22, fontWeight: 600 }}>{formatMilliQty(totalQty)}</Typography>
        </Box>
        <Box className="chat-panel p-4">
          <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>结存总金额（元）</Typography>
          <Typography sx={{ fontSize: 22, fontWeight: 600 }}>{formatMilliYuan(totalValue)}</Typography>
        </Box>
        <Box className="chat-panel p-4">
          <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>库存报警商品</Typography>
          <Typography sx={{ fontSize: 22, fontWeight: 600, color: alarmRows.length ? 'error.main' : 'text.primary' }}>
            {alarmRows.length}
          </Typography>
        </Box>
      </Box>

      <Box className="chat-panel p-4">
        <Box className="flex flex-wrap items-center gap-2 mb-3">
          <Button size="small" variant={tab === 0 ? 'contained' : 'text'} onClick={() => setTab(0)}>结存明细</Button>
          <Button size="small" variant={tab === 1 ? 'contained' : 'text'} onClick={() => setTab(1)}>库存报警</Button>
          <Button size="small" variant={tab === 2 ? 'contained' : 'text'} onClick={() => setTab(2)}>出入库流水</Button>
          <TextField size="small" placeholder="搜索商品编号、名称、批次" value={keyword}
            onChange={(e) => setKeyword(e.target.value)} sx={{ width: 240, ml: 'auto' }} />
          <TextField size="small" select label="仓库" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} sx={{ width: 150 }}>
            <MenuItem value="">全部仓库</MenuItem>
            {warehouses.map((w) => <MenuItem key={w.id} value={w.id}>{w.name}</MenuItem>)}
          </TextField>
        </Box>

        {tab === 0 && (
          <TableContainer>
            <Table size="small" sx={{ minWidth: 900 }}>
              <TableHead>
                <TableRow>
                  <TableCell>商品编号</TableCell><TableCell>商品名称</TableCell><TableCell>规格</TableCell>
                  <TableCell>仓库</TableCell><TableCell>批次号</TableCell><TableCell>入库日期</TableCell>
                  <TableCell align="right">结存数量</TableCell><TableCell align="right">单位成本</TableCell>
                  <TableCell align="right">结存金额</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {filtered.map((row, i) => (
                  <TableRow key={`${row.productId}-${row.batchNo}-${i}`} hover>
                    <TableCell>{row.code}</TableCell>
                    <TableCell>{row.name}</TableCell>
                    <TableCell>{row.spec}</TableCell>
                    <TableCell>{row.warehouseName}</TableCell>
                    <TableCell>{row.batchNo}</TableCell>
                    <TableCell>{row.inboundDate}</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 500 }}>{formatMilliQty(row.qtyMilli)}</TableCell>
                    <TableCell align="right">{formatMilliYuan(row.costPriceMilli)}</TableCell>
                    <TableCell align="right">{formatMilliYuan(row.amountMilli)}</TableCell>
                  </TableRow>
                ))}
                {filtered.length === 0 && (
                  <TableRow><TableCell colSpan={9} align="center" sx={{ py: 6, color: 'text.secondary' }}>暂无库存记录</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
        )}

        {tab === 1 && (
          <TableContainer>
            <Table size="small" sx={{ minWidth: 620 }}>
              <TableHead>
                <TableRow>
                  <TableCell>商品编号</TableCell><TableCell>商品名称</TableCell>
                  <TableCell align="right">当前结存</TableCell><TableCell align="right">最低库存</TableCell>
                  <TableCell>状态</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {alarmRows.map(([id, v]) => (
                  <TableRow key={id} hover>
                    <TableCell>{v.code}</TableCell>
                    <TableCell>{v.name}</TableCell>
                    <TableCell align="right">{formatMilliQty(v.qtyMilli)}</TableCell>
                    <TableCell align="right">{formatMilliQty(v.minStockMilli)}</TableCell>
                    <TableCell><Chip size="small" label="低于最低库存" sx={{ height: 22, fontSize: 11 }} /></TableCell>
                  </TableRow>
                ))}
                {alarmRows.length === 0 && (
                  <TableRow><TableCell colSpan={5} align="center" sx={{ py: 6, color: 'text.secondary' }}>库存充足，暂无报警</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
        )}

        {tab === 2 && (
          <TableContainer>
            <Table size="small" sx={{ minWidth: 820 }}>
              <TableHead>
                <TableRow>
                  <TableCell>时间</TableCell><TableCell>单据号</TableCell><TableCell>商品</TableCell>
                  <TableCell>批次</TableCell><TableCell align="right">数量变动</TableCell>
                  <TableCell align="right">金额变动</TableCell><TableCell>备注</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {flows.map((f) => {
                  const product = products.find((p) => p.id === f.productId);
                  return (
                    <TableRow key={f.id} hover>
                      <TableCell>{new Date(f.createdAt).toLocaleString('zh-CN')}</TableCell>
                      <TableCell>{f.docNo}</TableCell>
                      <TableCell>{product?.name ?? ''}</TableCell>
                      <TableCell>{f.batchNo}</TableCell>
                      <TableCell align="right" sx={{ color: f.qtyDeltaMilli >= 0 ? 'success.main' : 'error.main', fontWeight: 500 }}>
                        {f.qtyDeltaMilli >= 0 ? '+' : ''}{formatMilliQty(f.qtyDeltaMilli)}
                      </TableCell>
                      <TableCell align="right">{formatMilliYuan(f.amountDeltaMilli)}</TableCell>
                      <TableCell>{f.remark}</TableCell>
                    </TableRow>
                  );
                })}
                {flows.length === 0 && (
                  <TableRow><TableCell colSpan={7} align="center" sx={{ py: 6, color: 'text.secondary' }}>暂无出入库流水</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Box>
    </Box>
  );
}
