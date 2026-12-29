import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, FormControlLabel, MenuItem, Paper, Switch, Table, TableBody,
  TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import SaveOutlinedIcon from '@mui/icons-material/SaveOutlined';
import { db, newId } from '../db/database';
import { formatMilliQty, formatMilliYuan, multiplyMilliYuan, qtyToMilli, yuanToMilli } from '../db/money';
import { createOpeningStockDocument, listByAccount } from '../db/repositories/masterData';
import type { Operator, Product, StockBatch, Warehouse } from '../db/types';

interface Props {
  operator: Operator;
  onNotify: (text: string) => void;
}

interface Line {
  id: string;
  productId: string;
  qty: string;
  price: string;
  batchNo: string;
  shelf: string;
  remark: string;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export default function OpeningStockPage({ operator, onNotify }: Props) {
  const accountId = operator.accountId;
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [date, setDate] = useState(today());
  const [warehouseId, setWarehouseId] = useState('');
  const [remark, setRemark] = useState('期初建账');
  const [lines, setLines] = useState<Line[]>([]);
  const [error, setError] = useState('');
  const [showStock, setShowStock] = useState(false);
  const [stockRows, setStockRows] = useState<{ productName: string; code: string; batchNo: string; warehouseName: string; qtyMilli: number; costPriceMilli: number }[]>([]);
  const [revision, setRevision] = useState(0);

  const refresh = useCallback(() => setRevision((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [w, p] = await Promise.all([
        listByAccount<Warehouse>(db.warehouses, accountId),
        listByAccount<Product>(db.products, accountId),
      ]);
      if (cancelled) return;
      setWarehouses(w);
      setProducts(p.filter((x) => !x.disabled).sort((a, b) => a.code.localeCompare(b.code)));
      setWarehouseId((prev) => prev || w[0]?.id || '');

      const batches = await listByAccount<StockBatch>(db.stockBatches, accountId);
      const productById = new Map(p.map((x) => [x.id, x]));
      const whById = new Map(w.map((x) => [x.id, x.name]));
      setStockRows(batches.map((b) => ({
        productName: productById.get(b.productId)?.name ?? '',
        code: productById.get(b.productId)?.code ?? '',
        batchNo: b.batchNo,
        warehouseName: whById.get(b.warehouseId) ?? '',
        qtyMilli: b.qtyMilli,
        costPriceMilli: b.costPriceMilli,
      })).sort((a, b) => a.code.localeCompare(b.code)));
    })();
    return () => { cancelled = true; };
  }, [accountId, revision]);

  const totalAmountMilli = useMemo(() => lines.reduce((sum, line) => {
    const qty = qtyToMilli(line.qty || '0');
    const price = yuanToMilli(line.price || '0');
    return sum + multiplyMilliYuan(price, qty);
  }, 0), [lines]);

  function addLine() {
    const product = products[0];
    setLines((prev) => [...prev, {
      id: newId(), productId: product?.id ?? '', qty: '0',
      price: product ? formatMilliYuan(product.costPriceMilli, 4) : '0',
      batchNo: '', shelf: '', remark: '',
    }]);
  }

  function updateLine(id: string, patch: Partial<Line>) {
    setLines((prev) => prev.map((l) => l.id === id ? { ...l, ...patch } : l));
  }

  async function save() {
    try {
      if (lines.length === 0) throw new Error('请先添加至少一条期初商品明细');
      const doc = await createOpeningStockDocument({
        accountId, date, warehouseId, operatorId: operator.id, operatorName: operator.displayName, remark,
        items: lines.map((l) => ({
          productId: l.productId, qtyMilli: qtyToMilli(l.qty || '0'), priceMilli: yuanToMilli(l.price || '0'),
          batchNo: l.batchNo, shelf: l.shelf, remark: l.remark,
        })),
      });
      onNotify(`期初入库单 ${doc.no} 已建账，库存闭环已写入`);
      setLines([]);
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : '建账失败');
    }
  }

  return (
    <Box className="space-y-4">
      <Paper elevation={0} className="chat-panel" sx={{ p: 2.5 }}>
        <Box className="flex flex-wrap items-center justify-between gap-2 mb-1">
          <Typography sx={{ fontSize: 20, fontWeight: 600 }}>期初入库建账</Typography>
          <FormControlLabel control={<Switch size="small" checked={showStock} onChange={(e) => setShowStock(e.target.checked)} />}
            label="显示当前库存与批次" />
        </Box>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2.5 }}>
          按确认口径以「期初入库单」建账，单号前缀 RK + 日期 + 4 位流水，备注自动含「期初」，保证「期初 + 入库 − 出库 = 结存」。
        </Typography>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Box className="flex flex-wrap items-center gap-2.5 mb-3">
          <TextField size="small" type="date" label="期初日期" InputLabelProps={{ shrink: true }} value={date} onChange={(e) => setDate(e.target.value)} />
          <TextField size="small" select label="入库仓库" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} sx={{ minWidth: 160 }}>
            {warehouses.map((w) => <MenuItem key={w.id} value={w.id}>{w.name}</MenuItem>)}
          </TextField>
          <TextField size="small" label="备注" value={remark} onChange={(e) => setRemark(e.target.value)} sx={{ minWidth: 220 }} />
          <Button variant="contained" size="small" startIcon={<SaveOutlinedIcon />} onClick={save}>保存期初单</Button>
        </Box>

        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>商品</TableCell><TableCell>数量</TableCell><TableCell>进价(元)</TableCell>
                <TableCell align="right">金额(元)</TableCell><TableCell>批次号(留空按日期)</TableCell>
                <TableCell>货架</TableCell><TableCell>备注</TableCell><TableCell align="center">操作</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {lines.map((line) => (
                <TableRow key={line.id}>
                  <TableCell sx={{ minWidth: 200 }}>
                    <TextField size="small" select fullWidth value={line.productId} onChange={(e) => updateLine(line.id, { productId: e.target.value })}>
                      {products.map((p) => <MenuItem key={p.id} value={p.id}>{p.code} {p.name}</MenuItem>)}
                    </TextField>
                  </TableCell>
                  <TableCell><TextField size="small" sx={{ width: 90 }} value={line.qty} onChange={(e) => updateLine(line.id, { qty: e.target.value })} /></TableCell>
                  <TableCell><TextField size="small" sx={{ width: 90 }} value={line.price} onChange={(e) => updateLine(line.id, { price: e.target.value })} /></TableCell>
                  <TableCell align="right">{formatMilliYuan(multiplyMilliYuan(yuanToMilli(line.price || '0'), qtyToMilli(line.qty || '0')))}</TableCell>
                  <TableCell><TextField size="small" sx={{ width: 130 }} value={line.batchNo} onChange={(e) => updateLine(line.id, { batchNo: e.target.value })} /></TableCell>
                  <TableCell><TextField size="small" sx={{ width: 90 }} value={line.shelf} onChange={(e) => updateLine(line.id, { shelf: e.target.value })} /></TableCell>
                  <TableCell><TextField size="small" sx={{ width: 130 }} value={line.remark} onChange={(e) => updateLine(line.id, { remark: e.target.value })} /></TableCell>
                  <TableCell align="center">
                    <Button size="small" color="error" onClick={() => setLines((prev) => prev.filter((l) => l.id !== line.id))}>
                      <DeleteOutlineIcon fontSize="small" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {lines.length === 0 && (
                <TableRow><TableCell colSpan={8} align="center" sx={{ py: 6, color: 'text.secondary' }}>
                  暂无明细，点击下方「添加明细行」录入期初商品
                </TableCell></TableRow>
              )}
              <TableRow>
                <TableCell colSpan={3} align="right"><Button size="small" startIcon={<AddIcon />} onClick={addLine}>添加明细行</Button></TableCell>
                <TableCell align="right" sx={{ fontWeight: 600 }}>{formatMilliYuan(totalAmountMilli)}</TableCell>
                <TableCell colSpan={4} />
              </TableRow>
            </TableBody>
          </Table>
        </TableContainer>
      </Paper>

      {showStock && (
        <Paper elevation={0} className="chat-panel" sx={{ p: 2.5 }}>
          <Typography sx={{ fontSize: 16, fontWeight: 600, mb: 1.5 }}>当前库存与批次明细</Typography>
          <TableContainer>
            <Table size="small">
              <TableHead><TableRow>
                <TableCell>商品编号</TableCell><TableCell>商品名称</TableCell><TableCell>仓库</TableCell>
                <TableCell>批次号</TableCell><TableCell align="right">结存数量</TableCell><TableCell align="right">结存金额(元)</TableCell>
              </TableRow></TableHead>
              <TableBody>
                {stockRows.map((r, i) => (
                  <TableRow key={i} hover>
                    <TableCell>{r.code}</TableCell><TableCell>{r.productName}</TableCell><TableCell>{r.warehouseName}</TableCell>
                    <TableCell>{r.batchNo}</TableCell>
                    <TableCell align="right">{formatMilliQty(r.qtyMilli)}</TableCell>
                    <TableCell align="right">{formatMilliYuan(multiplyMilliYuan(r.costPriceMilli, r.qtyMilli))}</TableCell>
                  </TableRow>
                ))}
                {stockRows.length === 0 && <TableRow><TableCell colSpan={6} align="center" sx={{ py: 4 }}>暂无期初库存，请在上方录入并保存</TableCell></TableRow>}
              </TableBody>
            </Table>
          </TableContainer>
        </Paper>
      )}
    </Box>
  );
}
