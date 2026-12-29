import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box, Chip, IconButton, Tab, Tabs, TextField, Typography,
} from '@mui/material';
import SearchOutlinedIcon from '@mui/icons-material/SearchOutlined';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import { db } from '../../db/database';
import { formatMilliQty, formatMilliYuan } from '../../db/money';
import { listByAccount } from '../../db/repositories/masterData';
import { listDocumentsWithCost, listDocumentItems } from '../../db/repositories/documents';
import {
  REPORT_RANGES, buildMobileReportData, type ReportRange,
} from '../../mobile/stockReportData';
import type { Operator, Product, StockBatch, StockDocument, StockDocumentItem } from '../../db/types';

interface Props {
  operator: Operator;
  onNotify: (text: string) => void;
}

/** 移动端专用报表视图：KPI 卡片 + 日期区间 + 卡片式明细，替代宽表格 */
export default function MobileReportsPage({ operator, onNotify }: Props) {
  const accountId = operator.accountId;
  const [docs, setDocs] = useState<Array<StockDocument & { costMilli: number; grossMilli: number }>>([]);
  const [docItems, setDocItems] = useState<StockDocumentItem[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [batches, setBatches] = useState<StockBatch[]>([]);
  const [range, setRange] = useState<ReportRange>('all');
  const [tab, setTab] = useState(0);
  const [keyword, setKeyword] = useState('');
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

  const data = useMemo(
    () => buildMobileReportData({ docs, docItems, products, batches }, range),
    [docs, docItems, products, batches, range],
  );
  const k = keyword.trim().toLowerCase();
  const summaryRows = useMemo(() => data.summaryRows.filter((r) =>
    !k || [r.code, r.name].some((v) => v.toLowerCase().includes(k))), [data.summaryRows, k]);
  const costCards = useMemo(() => data.costCards.filter((c) =>
    !k || c.no.toLowerCase().includes(k)), [data.costCards, k]);
  const salesCards = useMemo(() => data.salesCards.filter((c) =>
    !k || c.no.toLowerCase().includes(k)), [data.salesCards, k]);

  return (
    <Box>
      {/* 日期区间横滑 */}
      <Box className="flex items-center gap-1 mb-2">
        <Box className="flex gap-1 overflow-x-auto flex-1" sx={{ scrollbarWidth: 'none', minWidth: 0 }}>
          {REPORT_RANGES.map((r) => (
            <Chip key={r.key} size="small" clickable label={r.label}
              color={range === r.key ? 'primary' : 'default'}
              variant={range === r.key ? 'filled' : 'outlined'}
              onClick={() => setRange(r.key)}
              sx={{ flexShrink: 0, height: 30, fontSize: 12 }} />
          ))}
        </Box>
        <IconButton aria-label="刷新报表" onClick={() => { refresh(); onNotify('报表数据已刷新'); }}>
          <RefreshRoundedIcon />
        </IconButton>
      </Box>

      {/* 核心 KPI 2×2 */}
      <Box className="grid grid-cols-2 gap-1.5 mb-2">
        <Box className="chat-panel p-3">
          <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>销售金额（元）</Typography>
          <Typography noWrap sx={{ fontSize: 20, fontWeight: 600, mt: 0.5 }}>
            {formatMilliYuan(data.totals.salesMilli)}
          </Typography>
        </Box>
        <Box className="chat-panel p-3">
          <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>发货成本（元）</Typography>
          <Typography noWrap sx={{ fontSize: 20, fontWeight: 600, mt: 0.5 }}>
            {formatMilliYuan(data.totals.costMilli)}
          </Typography>
        </Box>
        <Box className="chat-panel p-3">
          <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>销售毛利（元）</Typography>
          <Typography noWrap sx={{ fontSize: 20, fontWeight: 600, mt: 0.5,
            color: data.totals.grossMilli >= 0 ? 'success.main' : 'error.main' }}>
            {formatMilliYuan(data.totals.grossMilli)}
          </Typography>
        </Box>
        <Box className="chat-panel p-3">
          <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>综合毛利率</Typography>
          <Typography sx={{ fontSize: 20, fontWeight: 600, mt: 0.5 }}>
            {data.totals.grossRate === null ? '—' : `${data.totals.grossRate.toFixed(1)}%`}
          </Typography>
        </Box>
      </Box>

      {/* 卡片式报表 */}
      <Box className="chat-panel" sx={{ overflow: 'hidden' }}>
        <Tabs value={tab} onChange={(_, v: number) => setTab(v)} variant="fullWidth"
          sx={{ borderBottom: '1px solid var(--chat-border)', '& .MuiTab-root': { minHeight: 44, fontSize: 13 } }}>
          <Tab label="进销存汇总" />
          <Tab label="发货成本" />
          <Tab label="销售毛利" />
        </Tabs>

        <Box sx={{ p: 1.5 }}>
          <TextField size="small" fullWidth placeholder="搜索商品 / 单号" value={keyword}
            onChange={(e) => setKeyword(e.target.value)} sx={{ mb: 1.5 }}
            InputProps={{ startAdornment: <SearchOutlinedIcon fontSize="small" sx={{ mr: 0.8, color: 'text.secondary' }} /> }}
          />

          {tab === 0 && (
            <Box className="flex flex-col gap-1.5" data-testid="mobile-report-summary">
              <Typography sx={{ fontSize: 11.5, color: 'text.secondary', px: 0.5 }}>
                结存为当前实时库存，不受上方日期筛选影响
              </Typography>
              {summaryRows.map((r) => (
                <Box key={r.productId} className="chat-panel p-3">
                  <Box className="flex items-start justify-between gap-1">
                    <Box className="min-w-0">
                      <Typography sx={{ fontSize: 14.5, fontWeight: 600 }} noWrap>{r.name}</Typography>
                      <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>
                        {r.code} · {r.unit} · 结存 {formatMilliQty(r.qtyMilli)}
                      </Typography>
                    </Box>
                    <Box sx={{ textAlign: 'right', flexShrink: 0 }}>
                      <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>结存金额</Typography>
                      <Typography sx={{ fontSize: 15.5, fontWeight: 600 }}>¥{formatMilliYuan(r.endMilli)}</Typography>
                    </Box>
                  </Box>
                  <Box className="flex gap-3 mt-2" sx={{ pt: 1.2, borderTop: '1px solid var(--chat-border)' }}>
                    <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>
                      入库 <Box component="span" sx={{ color: 'text.primary', fontWeight: 500 }}>¥{formatMilliYuan(r.inMilli)}</Box>
                    </Typography>
                    <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>
                      出库成本 <Box component="span" sx={{ color: 'text.primary', fontWeight: 500 }}>¥{formatMilliYuan(r.outMilli)}</Box>
                    </Typography>
                  </Box>
                </Box>
              ))}
              {summaryRows.length === 0 && (
                <Typography sx={{ py: 6, textAlign: 'center', fontSize: 13, color: 'text.secondary' }}>
                  暂无库存数据
                </Typography>
              )}
            </Box>
          )}

          {tab === 1 && (
            <Box className="flex flex-col gap-1.5" data-testid="mobile-report-cost">
              {costCards.map((c) => (
                <Box key={c.id} className="chat-panel p-3">
                  <Box className="flex items-start justify-between gap-1">
                    <Box className="min-w-0">
                      <Typography sx={{ fontSize: 13.5, fontWeight: 600 }} noWrap>{c.no}</Typography>
                      <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>
                        {c.date} · {c.typeLabel} · {formatMilliQty(c.totalQtyMilli)} 件
                      </Typography>
                    </Box>
                    <Box sx={{ textAlign: 'right', flexShrink: 0 }}>
                      <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>出库成本</Typography>
                      <Typography sx={{ fontSize: 15.5, fontWeight: 600 }}>¥{formatMilliYuan(c.costMilli)}</Typography>
                    </Box>
                  </Box>
                </Box>
              ))}
              {costCards.length === 0 && (
                <Typography sx={{ py: 6, textAlign: 'center', fontSize: 13, color: 'text.secondary' }}>
                  暂无出库成本单据
                </Typography>
              )}
            </Box>
          )}

          {tab === 2 && (
            <Box className="flex flex-col gap-1.5" data-testid="mobile-report-sales">
              {salesCards.map((c) => (
                <Box key={c.id} className="chat-panel p-3">
                  <Box className="flex items-start justify-between gap-1">
                    <Box className="min-w-0">
                      <Typography sx={{ fontSize: 13.5, fontWeight: 600 }} noWrap>{c.no}</Typography>
                      <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>
                        {c.date} · 销售额 ¥{formatMilliYuan(c.totalAmountMilli)} · 成本 ¥{formatMilliYuan(c.costMilli)}
                      </Typography>
                    </Box>
                    <Chip size="small" label={c.grossRate === null ? '—' : `${c.grossRate.toFixed(1)}%`}
                      sx={{ height: 22, fontSize: 11, flexShrink: 0 }} />
                  </Box>
                  <Box className="flex items-center justify-between mt-1.5"
                    sx={{ pt: 1, borderTop: '1px solid var(--chat-border)' }}>
                    <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>毛利</Typography>
                    <Typography sx={{ fontSize: 15.5, fontWeight: 600,
                      color: c.grossMilli >= 0 ? 'success.main' : 'error.main' }}>
                      ¥{formatMilliYuan(c.grossMilli)}
                    </Typography>
                  </Box>
                </Box>
              ))}
              {salesCards.length === 0 && (
                <Typography sx={{ py: 6, textAlign: 'center', fontSize: 13, color: 'text.secondary' }}>
                  暂无销售单据
                </Typography>
              )}
            </Box>
          )}
        </Box>
      </Box>
    </Box>
  );
}
