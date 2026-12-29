import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box, Button, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography,
} from '@mui/material';
import { db } from '../db/database';
import { formatMilliQty, formatMilliYuan, multiplyMilliYuan } from '../db/money';
import { listByAccount } from '../db/repositories/masterData';
import { listDocumentsWithCost, listDocumentItems } from '../db/repositories/documents';
import type { Operator, Product, StockBatch, StockDocument, StockDocumentItem } from '../db/types';

interface Props {
  operator: Operator;
  onNotify: (text: string) => void;
}

/** 核心统计报表：进销存汇总、发货成本汇总、销售毛利汇总 */
export default function ReportsPage({ operator, onNotify }: Props) {
  const accountId = operator.accountId;
  const [tab, setTab] = useState(0);
  const [docs, setDocs] = useState<Array<StockDocument & { costMilli: number; grossMilli: number }>>([]);
  const [docItems, setDocItems] = useState<StockDocumentItem[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [batches, setBatches] = useState<StockBatch[]>([]);
  const [revision, setRevision] = useState(0);

  const refresh = useCallback(() => setRevision((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [list, prods, batchRows] = await Promise.all([
        listDocumentsWithCost(accountId, { status: 'approved' }),
        listByAccount<Product>(db.products, accountId),
        listByAccount<StockBatch>(db.stockBatches, accountId),
      ]);
      const itemLists = await Promise.all(list.map((d) => listDocumentItems(d.id)));
      if (cancelled) return;
      setDocs(list);
      setDocItems(itemLists.flat());
      setProducts(prods);
      setBatches(batchRows);
    })();
    return () => { cancelled = true; };
  }, [accountId, revision]);

  /** 进销存汇总：入库金额 + 出库成本 + 当前结存 */
  const summaryRows = useMemo(() => {
    const map = new Map<string, { code: string; name: string; unit: string; inMilli: number; outMilli: number; endMilli: number; qtyMilli: number }>();
    const ensure = (productId: string) => {
      const product = products.find((p) => p.id === productId);
      const row = map.get(productId) ?? {
        code: product?.code ?? '', name: product?.name ?? '', unit: product?.unit ?? '',
        inMilli: 0, outMilli: 0, endMilli: 0, qtyMilli: 0,
      };
      map.set(productId, row);
      return row;
    };
    for (const batch of batches) {
      const row = ensure(batch.productId);
      row.endMilli += multiplyMilliYuan(batch.costPriceMilli, batch.qtyMilli);
      row.qtyMilli += batch.qtyMilli;
    }
    for (const item of docItems) {
      const doc = docs.find((d) => d.id === item.documentId);
      if (!doc) continue;
      const row = ensure(item.productId);
      if (doc.type === 'sales' || doc.type === 'dept_issue' || doc.type === 'stocktake_loss') {
        row.outMilli += multiplyMilliYuan(item.costPriceMilli, item.qtyMilli);
      } else {
        row.inMilli += multiplyMilliYuan(item.priceMilli, item.qtyMilli);
      }
    }
    return [...map.entries()].map(([id, v]) => ({ id, ...v }));
  }, [batches, docs, docItems, products]);

  const costDocs = useMemo(() => docs.filter((d) => d.type === 'sales' || d.type === 'dept_issue' || d.type === 'stocktake_loss'), [docs]);
  const salesDocs = useMemo(() => docs.filter((d) => d.type === 'sales'), [docs]);
  const totalCost = costDocs.reduce((sum, d) => sum + d.costMilli, 0);
  const totalIncome = salesDocs.reduce((sum, d) => sum + d.totalAmountMilli, 0);
  const totalGross = salesDocs.reduce((sum, d) => sum + d.grossMilli, 0);

  return (
    <Box>
      <Box className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <Box>
          <Typography sx={{ fontSize: 22, fontWeight: 600 }}>统计报表</Typography>
          <Typography sx={{ fontSize: 13, color: 'text.secondary', mt: 0.3 }}>
            一期先交付进销存汇总、发货成本与销售毛利三张核心报表，其余报表在 M3 一并开放。
          </Typography>
        </Box>
        <Button size="small" variant="outlined" onClick={() => { refresh(); onNotify('报表数据已刷新'); }}>刷新数据</Button>
      </Box>

      <Box className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        <Box className="chat-panel p-4">
          <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>销售金额（元）</Typography>
          <Typography sx={{ fontSize: 22, fontWeight: 600 }}>{formatMilliYuan(totalIncome)}</Typography>
        </Box>
        <Box className="chat-panel p-4">
          <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>发货成本（元）</Typography>
          <Typography sx={{ fontSize: 22, fontWeight: 600 }}>{formatMilliYuan(totalCost)}</Typography>
        </Box>
        <Box className="chat-panel p-4">
          <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>销售毛利（元）</Typography>
          <Typography sx={{ fontSize: 22, fontWeight: 600 }}>{formatMilliYuan(totalGross)}</Typography>
        </Box>
        <Box className="chat-panel p-4">
          <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>毛利率</Typography>
          <Typography sx={{ fontSize: 22, fontWeight: 600 }}>
            {totalIncome > 0 ? `${((totalGross / totalIncome) * 100).toFixed(1)}%` : '—'}
          </Typography>
        </Box>
      </Box>

      <Box className="chat-panel p-4">
        <Box className="flex flex-wrap items-center gap-2 mb-3">
          <Button size="small" variant={tab === 0 ? 'contained' : 'text'} onClick={() => setTab(0)}>进销存汇总表</Button>
          <Button size="small" variant={tab === 1 ? 'contained' : 'text'} onClick={() => setTab(1)}>发货成本汇总表</Button>
          <Button size="small" variant={tab === 2 ? 'contained' : 'text'} onClick={() => setTab(2)}>销售毛利汇总表</Button>
        </Box>

        {tab === 0 && (
          <TableContainer>
            <Table size="small" sx={{ minWidth: 760 }}>
              <TableHead>
                <TableRow>
                  <TableCell>商品编号</TableCell><TableCell>商品名称</TableCell><TableCell>单位</TableCell>
                  <TableCell align="right">入库金额</TableCell><TableCell align="right">出库成本</TableCell>
                  <TableCell align="right">结存金额</TableCell><TableCell align="right">结存数量</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {summaryRows.map((row) => (
                  <TableRow key={row.id} hover>
                    <TableCell>{row.code}</TableCell>
                    <TableCell>{row.name}</TableCell>
                    <TableCell>{row.unit}</TableCell>
                    <TableCell align="right">{formatMilliYuan(row.inMilli)}</TableCell>
                    <TableCell align="right">{formatMilliYuan(row.outMilli)}</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 600 }}>{formatMilliYuan(row.endMilli)}</TableCell>
                    <TableCell align="right">{formatMilliQty(row.qtyMilli)}</TableCell>
                  </TableRow>
                ))}
                {summaryRows.length === 0 && (
                  <TableRow><TableCell colSpan={7} align="center" sx={{ py: 6, color: 'text.secondary' }}>暂无库存数据</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
        )}

        {tab === 1 && (
          <TableContainer>
            <Table size="small" sx={{ minWidth: 720 }}>
              <TableHead>
                <TableRow>
                  <TableCell>单号</TableCell><TableCell>日期</TableCell><TableCell>类型</TableCell>
                  <TableCell align="right">数量</TableCell><TableCell align="right">出库成本（元）</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {costDocs.map((d) => (
                  <TableRow key={d.id} hover>
                    <TableCell sx={{ fontWeight: 500 }}>{d.no}</TableCell>
                    <TableCell>{d.date}</TableCell>
                    <TableCell>{d.type === 'sales' ? '商品销售' : d.type === 'dept_issue' ? '部门领用' : '库存盘亏'}</TableCell>
                    <TableCell align="right">{formatMilliQty(d.totalQtyMilli)}</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 600 }}>{formatMilliYuan(d.costMilli)}</TableCell>
                  </TableRow>
                ))}
                {costDocs.length === 0 && (
                  <TableRow><TableCell colSpan={5} align="center" sx={{ py: 6, color: 'text.secondary' }}>暂无出库单据</TableCell></TableRow>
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
                  <TableCell>单号</TableCell><TableCell>日期</TableCell><TableCell align="right">销售金额</TableCell>
                  <TableCell align="right">发货成本</TableCell><TableCell align="right">毛利</TableCell>
                  <TableCell align="right">毛利率</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {salesDocs.map((d) => (
                  <TableRow key={d.id} hover>
                    <TableCell sx={{ fontWeight: 500 }}>{d.no}</TableCell>
                    <TableCell>{d.date}</TableCell>
                    <TableCell align="right">{formatMilliYuan(d.totalAmountMilli)}</TableCell>
                    <TableCell align="right">{formatMilliYuan(d.costMilli)}</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 600, color: d.grossMilli >= 0 ? 'success.main' : 'error.main' }}>
                      {formatMilliYuan(d.grossMilli)}
                    </TableCell>
                    <TableCell align="right">
                      {d.totalAmountMilli > 0 ? `${((d.grossMilli / d.totalAmountMilli) * 100).toFixed(1)}%` : '—'}
                    </TableCell>
                  </TableRow>
                ))}
                {salesDocs.length === 0 && (
                  <TableRow><TableCell colSpan={6} align="center" sx={{ py: 6, color: 'text.secondary' }}>暂无销售单据</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Box>
    </Box>
  );
}
