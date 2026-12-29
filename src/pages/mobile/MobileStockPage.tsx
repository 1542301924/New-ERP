import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box, Button, Chip, Divider, IconButton, Tab, Tabs, TextField, Typography,
} from '@mui/material';
import SearchOutlinedIcon from '@mui/icons-material/SearchOutlined';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import ExpandLessRoundedIcon from '@mui/icons-material/ExpandLessRounded';
import AddShoppingCartOutlinedIcon from '@mui/icons-material/AddShoppingCartOutlined';
import { db } from '../../db/database';
import { formatMilliQty, formatMilliYuan } from '../../db/money';
import { listByAccount } from '../../db/repositories/masterData';
import { buildMobileStockData } from '../../mobile/stockReportData';
import type { DocumentType, Operator, Product, StockBatch, StockFlow, Warehouse } from '../../db/types';

interface Props {
  operator: Operator;
  onNotify: (text: string) => void;
  onOpenDoc: (type: DocumentType) => void;
}

/** 移动端专用库存视图：卡片式结存 / 预警 / 流水，无宽表格横向滚动 */
export default function MobileStockPage({ operator, onNotify, onOpenDoc }: Props) {
  const accountId = operator.accountId;
  const [products, setProducts] = useState<Product[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [batches, setBatches] = useState<StockBatch[]>([]);
  const [flows, setFlows] = useState<StockFlow[]>([]);
  const [keyword, setKeyword] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [tab, setTab] = useState(0);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);

  const refresh = useCallback(() => setRevision((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [prods, whs, batchRows, flowRows] = await Promise.all([
        listByAccount<Product>(db.products, accountId),
        listByAccount<Warehouse>(db.warehouses, accountId),
        listByAccount<StockBatch>(db.stockBatches, accountId),
        listByAccount<StockFlow>(db.stockFlows, accountId),
      ]);
      if (cancelled) return;
      setProducts(prods);
      setWarehouses(whs);
      setBatches(batchRows);
      setFlows(flowRows);
    })();
    return () => { cancelled = true; };
  }, [accountId, revision]);

  const data = useMemo(
    () => buildMobileStockData({ products, warehouses, batches, flows }, { keyword, warehouseId }),
    [products, warehouses, batches, flows, keyword, warehouseId],
  );

  return (
    <Box>
      {/* 搜索与刷新 */}
      <Box className="flex items-center gap-1.5 mb-2">
        <TextField size="small" fullWidth placeholder="搜索商品名 / 编号 / 批次"
          value={keyword} onChange={(e) => setKeyword(e.target.value)}
          InputProps={{ startAdornment: <SearchOutlinedIcon fontSize="small" sx={{ mr: 0.8, color: 'text.secondary' }} /> }}
        />
        <IconButton aria-label="刷新库存" onClick={() => { refresh(); onNotify('库存数据已刷新'); }}>
          <RefreshRoundedIcon />
        </IconButton>
      </Box>

      {/* 仓库横滑筛选 */}
      <Box className="flex gap-1 overflow-x-auto pb-1 mb-2" sx={{ scrollbarWidth: 'none' }}>
        <Chip size="small" clickable label="全部仓库" color={warehouseId === '' ? 'primary' : 'default'}
          variant={warehouseId === '' ? 'filled' : 'outlined'}
          onClick={() => setWarehouseId('')} sx={{ flexShrink: 0, height: 30, fontSize: 12 }} />
        {warehouses.map((w) => (
          <Chip key={w.id} size="small" clickable label={w.name} color={warehouseId === w.id ? 'primary' : 'default'}
            variant={warehouseId === w.id ? 'filled' : 'outlined'}
            onClick={() => setWarehouseId(w.id)} sx={{ flexShrink: 0, height: 30, fontSize: 12 }} />
        ))}
      </Box>

      {/* 关键指标 3 列 */}
      <Box className="grid grid-cols-3 gap-1.5 mb-2">
        <Box className="chat-panel p-2.5">
          <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>商品种类</Typography>
          <Typography sx={{ fontSize: 19, fontWeight: 600, mt: 0.3 }}>{data.totals.productCount}</Typography>
        </Box>
        <Box className="chat-panel p-2.5">
          <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>结存金额（元）</Typography>
          <Typography noWrap sx={{ fontSize: 17, fontWeight: 600, mt: 0.5 }}>
            {formatMilliYuan(data.totals.totalAmountMilli)}
          </Typography>
        </Box>
        <Box className="chat-panel p-2.5">
          <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>库存预警</Typography>
          <Typography sx={{ fontSize: 19, fontWeight: 600, mt: 0.3,
            color: data.totals.alarmCount ? 'error.main' : 'text.primary' }}>
            {data.totals.alarmCount}
          </Typography>
        </Box>
      </Box>

      {/* 分段切换 */}
      <Box className="chat-panel" sx={{ overflow: 'hidden' }}>
        <Tabs value={tab} onChange={(_, v: number) => setTab(v)} variant="fullWidth"
          sx={{ borderBottom: '1px solid var(--chat-border)', '& .MuiTab-root': { minHeight: 44, fontSize: 13 } }}>
          <Tab label={`结存（${data.cards.length}）`} />
          <Tab label={`预警（${data.alarms.length}）`} />
          <Tab label={`流水（${data.flows.length}）`} />
        </Tabs>

        <Box sx={{ p: 1.5 }}>
          {tab === 0 && (
            <Box className="flex flex-col gap-1.5" data-testid="mobile-stock-cards">
              {data.cards.map((card) => {
                const expanded = expandedId === card.productId;
                return (
                  <Box key={card.productId} className="chat-panel p-3" sx={{ cursor: 'pointer' }}
                    onClick={() => setExpandedId(expanded ? null : card.productId)}>
                    <Box className="flex items-start gap-1">
                      <Box className="min-w-0 flex-1">
                        <Box className="flex items-center gap-1 flex-wrap">
                          <Typography sx={{ fontSize: 14.5, fontWeight: 600 }}>{card.name}</Typography>
                          {card.isAlarm && <Chip size="small" label="低于最低库存"
                            color="error" sx={{ height: 19, fontSize: 10.5 }} />}
                        </Box>
                        <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mt: 0.3 }}>
                          {card.code} · {card.spec || card.unit} · {card.batches.length} 个批次
                        </Typography>
                      </Box>
                      {expanded ? <ExpandLessRoundedIcon fontSize="small" /> : <ExpandMoreRoundedIcon fontSize="small" />}
                    </Box>
                    <Box className="flex items-end justify-between mt-2">
                      <Box>
                        <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>结存数量</Typography>
                        <Typography sx={{ fontSize: 20, fontWeight: 600, lineHeight: 1.2 }}>
                          {formatMilliQty(card.qtyMilli)} <Typography component="span" sx={{ fontSize: 11.5, fontWeight: 400, color: 'text.secondary' }}>{card.unit}</Typography>
                        </Typography>
                      </Box>
                      <Box sx={{ textAlign: 'right' }}>
                        <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>结存金额（元）</Typography>
                        <Typography sx={{ fontSize: 15.5, fontWeight: 600 }}>{formatMilliYuan(card.amountMilli)}</Typography>
                      </Box>
                    </Box>
                    {expanded && (
                      <Box sx={{ mt: 1.5, pt: 1, borderTop: '1px solid var(--chat-border)' }}>
                        {card.batches.map((b) => (
                          <Box key={b.id} className="flex items-center justify-between gap-2 py-1">
                            <Box className="min-w-0">
                              <Typography sx={{ fontSize: 12, fontWeight: 500 }} noWrap>
                                {b.batchNo || '无批次'} · {b.warehouseName}
                              </Typography>
                              <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>
                                入库 {b.inboundDate} · 成本 ¥{formatMilliYuan(b.costPriceMilli)}
                              </Typography>
                            </Box>
                            <Box sx={{ textAlign: 'right', flexShrink: 0 }}>
                              <Typography sx={{ fontSize: 12.5, fontWeight: 600 }}>{formatMilliQty(b.qtyMilli)}</Typography>
                              <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>¥{formatMilliYuan(b.amountMilli)}</Typography>
                            </Box>
                          </Box>
                        ))}
                        {card.minStockMilli > 0 && (
                          <Typography sx={{ fontSize: 11, color: 'text.secondary', pt: 0.5 }}>
                            最低库存：{formatMilliQty(card.minStockMilli)} {card.unit}
                          </Typography>
                        )}
                      </Box>
                    )}
                  </Box>
                );
              })}
              {data.cards.length === 0 && (
                <Typography sx={{ py: 6, textAlign: 'center', fontSize: 13, color: 'text.secondary' }}>
                  暂无符合条件的库存记录
                </Typography>
              )}
            </Box>
          )}

          {tab === 1 && (
            <Box className="flex flex-col gap-1.5" data-testid="mobile-stock-alarms">
              <Box className="flex items-center justify-between mb-0.5">
                <Typography sx={{ fontSize: 12.5, fontWeight: 600 }}>待补货商品（{data.alarms.length}）</Typography>
                <Box className="flex gap-1">
                  <Button size="small" variant="outlined" onClick={() => onOpenDoc('stocktake_surplus')}
                    sx={{ minHeight: 30, fontSize: 11.5, px: 1.5 }}>盘盈单</Button>
                  <Button size="small" variant="outlined" onClick={() => onOpenDoc('stocktake_loss')}
                    sx={{ minHeight: 30, fontSize: 11.5, px: 1.5 }}>盘亏单</Button>
                </Box>
              </Box>
              {data.alarms.map((card) => (
                <Box key={card.productId} className="chat-panel p-3" sx={{ borderColor: 'error.main' }}>
                  <Box className="flex items-start justify-between gap-1">
                    <Box className="min-w-0">
                      <Typography sx={{ fontSize: 14.5, fontWeight: 600 }}>{card.name}</Typography>
                      <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mt: 0.3 }}>
                        {card.code} · {card.spec || card.unit}
                      </Typography>
                    </Box>
                    <Chip size="small" label="需补货" color="error" sx={{ height: 21, fontSize: 10.5 }} />
                  </Box>
                  <Box className="flex items-center justify-between mt-2">
                    <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>
                      现有 <Box component="span" sx={{ color: 'error.main', fontWeight: 600 }}>
                        {formatMilliQty(card.qtyMilli)}
                      </Box> / 最低 {formatMilliQty(card.minStockMilli)} {card.unit}
                    </Typography>
                    <Typography sx={{ fontSize: 12.5, fontWeight: 600, color: 'error.main' }}>
                      缺 {formatMilliQty(card.shortageMilli)}
                    </Typography>
                  </Box>
                  <Divider sx={{ my: 1.2 }} />
                  <Button size="small" variant="outlined" fullWidth
                    startIcon={<AddShoppingCartOutlinedIcon />}
                    onClick={() => onOpenDoc('purchase_in')}
                    sx={{ minHeight: 36, borderColor: 'error.main', color: 'error.main' }}>
                    去采购入库补货
                  </Button>
                </Box>
              ))}
              {data.alarms.length === 0 && (
                <Typography sx={{ py: 6, textAlign: 'center', fontSize: 13, color: 'text.secondary' }}>
                  库存充足，暂无预警
                </Typography>
              )}
            </Box>
          )}

          {tab === 2 && (
            <Box className="flex flex-col gap-1.5" data-testid="mobile-stock-flows">
              {data.flows.map((f) => {
                const inbound = f.qtyDeltaMilli >= 0;
                return (
                  <Box key={f.id} className="chat-panel p-3">
                    <Box className="flex items-start justify-between gap-1">
                      <Box className="min-w-0">
                        <Typography sx={{ fontSize: 14, fontWeight: 600 }} noWrap>{f.productName}</Typography>
                        <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>
                          {f.docNo} · {f.batchNo || '无批次'}
                        </Typography>
                      </Box>
                      <Typography sx={{ fontSize: 15, fontWeight: 600, flexShrink: 0,
                        color: inbound ? 'success.main' : 'error.main' }}>
                        {inbound ? '+' : ''}{formatMilliQty(f.qtyDeltaMilli)}
                      </Typography>
                    </Box>
                    <Box className="flex items-center justify-between mt-1.5">
                      <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>
                        {new Date(f.createdAt).toLocaleString('zh-CN', {
                          month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
                        })}
                        {f.warehouseName ? ` · ${f.warehouseName}` : ''}
                      </Typography>
                      <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>
                        金额 {formatMilliYuan(f.amountDeltaMilli)} 元
                      </Typography>
                    </Box>
                    {f.remark && (
                      <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mt: 0.6 }} noWrap>
                        备注：{f.remark}
                      </Typography>
                    )}
                  </Box>
                );
              })}
              {data.flows.length === 0 && (
                <Typography sx={{ py: 6, textAlign: 'center', fontSize: 13, color: 'text.secondary' }}>
                  暂无出入库流水
                </Typography>
              )}
            </Box>
          )}
        </Box>
      </Box>
    </Box>
  );
}
