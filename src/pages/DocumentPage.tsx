import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  IconButton, MenuItem, Tab, Table, TableBody, TableCell, TableContainer, TableHead,
  TableRow, Tabs, TextField, Tooltip, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import SaveOutlinedIcon from '@mui/icons-material/SaveOutlined';
import QrCodeScannerOutlinedIcon from '@mui/icons-material/QrCodeScannerOutlined';
import Inventory2OutlinedIcon from '@mui/icons-material/Inventory2Outlined';
import RedeemOutlinedIcon from '@mui/icons-material/RedeemOutlined';
import CheckCircleOutlineRoundedIcon from '@mui/icons-material/CheckCircleOutlineRounded';
import BlockOutlinedIcon from '@mui/icons-material/BlockOutlined';
import PrintOutlinedIcon from '@mui/icons-material/PrintOutlined';
import { db } from '../db/database';
import { formatMilliQty, formatMilliYuan, qtyToMilli, yuanToMilli } from '../db/money';
import { listByAccount } from '../db/repositories/masterData';
import { toChineseAmount } from '../utils/chineseAmount';
import {
  DOCUMENT_CONFIG, approveDocument, createDocument, listDocumentItems, listDocuments,
  voidDocument, type DocumentItemInput,
} from '../db/repositories/documents';
import type { Department, DocumentType, Operator, Partner, Product, StockDocument, Warehouse } from '../db/types';
import ProductPickerDialog from '../components/ProductPickerDialog';
import PrintPreviewDialog from '../components/PrintPreviewDialog';
import { buildDocumentPrintContext } from '../db/repositories/printContext';
import { defaultPrintContext } from '../print/render';
import type { PrintContext, PrintRow } from '../print/fields';

interface Props {
  type: DocumentType;
  operator: Operator;
  onNotify: (text: string) => void;
  onBack: () => void;
}

interface Line {
  id: string;
  productId: string;
  qty: string;
  price: string;
  batchNo: string;
  shelf: string;
  remark: string;
  isGift: boolean;
  isKit: boolean;
}

const STATUS_LABEL: Record<StockDocument['status'], string> = {
  draft: '草稿', pending_audit: '待审核', approved: '已生效', void: '已作废',
};

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export default function DocumentPage({ type, operator, onNotify, onBack }: Props) {
  const config = DOCUMENT_CONFIG[type];
  const accountId = operator.accountId;
  const [tab, setTab] = useState(0);
  const [date, setDate] = useState(today());
  const [warehouseId, setWarehouseId] = useState('');
  const [partnerId, setPartnerId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [sourceDocId, setSourceDocId] = useState('');
  const [received, setReceived] = useState('');
  const [remark, setRemark] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [error, setError] = useState('');
  const [products, setProducts] = useState<Product[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [partners, setPartners] = useState<Partner[]>([]);
  const [departments, setDepartments] = useState<{ id: string; name: string }[]>([]);
  const [picker, setPicker] = useState<'normal' | 'kit' | 'gift' | null>(null);
  const [scanCode, setScanCode] = useState('');
  const [revision, setRevision] = useState(0);
  const [docs, setDocs] = useState<StockDocument[]>([]);
  const [detailDoc, setDetailDoc] = useState<StockDocument | null>(null);
  const [detailRows, setDetailRows] = useState<Awaited<ReturnType<typeof listDocumentItems>>>([]);
  const [printOpen, setPrintOpen] = useState(false);
  const [printCtx, setPrintCtx] = useState<PrintContext | null>(null);
  const [printRows, setPrintRows] = useState<PrintRow[]>([]);
  const [printDoc, setPrintDoc] = useState<StockDocument | null>(null);

  const refresh = useCallback(() => setRevision((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [prods, whs, pts, deps] = await Promise.all([
        listByAccount<Product>(db.products, accountId),
        listByAccount<Warehouse>(db.warehouses, accountId),
        listByAccount<Partner>(db.partners, accountId),
        listByAccount<Department>(db.departments, accountId),
      ]);
      if (cancelled) return;
      setProducts(prods.filter((p) => !p.disabled));
      setWarehouses(whs.filter((w) => w.enabled));
      setPartners(pts.filter((p) => (config.partnerKind === 'supplier' ? p.kind === 'supplier' : p.kind === 'customer')));
      setDepartments(deps);
      setWarehouseId((prev) => prev || whs[0]?.id || '');
      const list = await listDocuments(accountId, { type });
      if (!cancelled) setDocs(list);
    })();
    return () => { cancelled = true; };
  }, [accountId, config.partnerKind, type, revision]);

  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  const totalQty = useMemo(() => lines.reduce((sum, l) => sum + qtyToMilli(l.qty || '0'), 0), [lines]);
  const totalAmount = useMemo(() => lines.reduce((sum, l) => {
    if (l.isGift) return sum;
    return sum + Math.round((yuanToMilli(l.price || '0') * qtyToMilli(l.qty || '0')) / 1000);
  }, 0), [lines]);
  const receivedMilli = yuanToMilli(received || '0');
  const balanceMilli = totalAmount - receivedMilli;

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (tab !== 0) return;
      if (event.key === 'F2') { event.preventDefault(); setPicker('normal'); }
      if (event.key === 'F3') { event.preventDefault(); setPicker('kit'); }
      if (event.key === 'F5') { event.preventDefault(); void save(); }
      if (event.key === 'Escape') { event.preventDefault(); onBack(); }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  function defaultPrice(product: Product): number {
    return config.priceSource === 'sale' ? product.salePriceMilli : product.costPriceMilli;
  }

  function addProducts(picked: Product[], asGift: boolean) {
    const added: Line[] = [];
    for (const product of picked) {
      added.push({
        id: `${product.id}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        productId: product.id,
        qty: '1',
        price: asGift ? '0' : formatMilliYuan(defaultPrice(product), 4).replace(/0+$/, '').replace(/\.$/, ''),
        batchNo: product.defaultBatchNo || '',
        shelf: product.shelf,
        remark: '',
        isGift: asGift,
        isKit: product.isKit,
      });
    }
    setLines((prev) => [...prev, ...added]);
    onNotify(`已添加 ${added.length} 行明细${asGift ? '（赠品）' : ''}`);
  }

  function updateLine(id: string, patch: Partial<Line>) {
    setLines((prev) => prev.map((l) => l.id === id ? { ...l, ...patch } : l));
  }

  function handleScan() {
    const code = scanCode.trim();
    if (!code) return;
    const found = products.find((p) => p.barcode === code);
    if (!found) {
      onNotify('未找到该条码对应的商品');
      return;
    }
    setLines((prev) => {
      const exist = prev.find((l) => l.productId === found.id);
      if (exist) {
        return prev.map((l) => l.id === exist.id
          ? { ...l, qty: formatMilliQty(qtyToMilli(l.qty || '0') + 1000) }
          : l);
      }
      return [...prev, {
        id: `${found.id}-${Date.now()}`, productId: found.id, qty: '1',
        price: formatMilliYuan(defaultPrice(found), 4).replace(/0+$/, '').replace(/\.$/, ''),
        batchNo: found.defaultBatchNo || '', shelf: found.shelf, remark: '', isGift: false, isKit: found.isKit,
      }];
    });
    setScanCode('');
    onNotify(`扫码命中：${found.code} ${found.name}`);
  }

  async function save() {
    setError('');
    try {
      if (lines.length === 0) throw new Error('请先添加商品明细');
      const items: DocumentItemInput[] = lines.map((l) => {
        return {
          productId: l.productId,
          qtyMilli: qtyToMilli(l.qty || '0'),
          priceMilli: yuanToMilli(l.price || '0'),
          batchNo: l.batchNo,
          shelf: l.shelf,
          remark: l.remark,
          isGift: l.isGift,
          kitQty: l.isKit ? qtyToMilli(l.qty || '0') : undefined,
        };
      });
      const doc = await createDocument({
        accountId, type, date, warehouseId,
        partnerId: partnerId || undefined,
        departmentId: departmentId || undefined,
        operatorId: operator.id, operatorName: operator.displayName,
        remark, receivedAmountMilli: receivedMilli,
        sourceDocId: sourceDocId || undefined,
        items,
      });
      setLines([]);
      setRemark('');
      setReceived('');
      refresh();
      setTab(doc.status === 'pending_audit' ? 1 : 2);
      onNotify(`${config.title} ${doc.no} 已保存${doc.status === 'pending_audit' ? '，等待审核生效' : '并已生效'}`);
    } catch (e) {
      const message = e instanceof Error ? e.message : '保存失败';
      setError(message);
      onNotify(message);
    }
  }

  async function handleApprove(doc: StockDocument) {
    try {
      await approveDocument(doc.id, operator);
      refresh();
      onNotify(`单据 ${doc.no} 已审核生效`);
    } catch (e) {
      onNotify(e instanceof Error ? e.message : '审核失败');
    }
  }

  async function handleVoid(doc: StockDocument) {
    try {
      await voidDocument(doc.id, operator);
      refresh();
      onNotify(`单据 ${doc.no} 已作废，库存与帐款已回滚`);
    } catch (e) {
      onNotify(e instanceof Error ? e.message : '作废失败');
    }
  }

  async function openDetail(doc: StockDocument) {
    setDetailDoc(doc);
    setDetailRows(await listDocumentItems(doc.id));
  }

  async function handlePrint(doc: StockDocument) {
    try {
      const { ctx, rows } = await buildDocumentPrintContext(doc.id);
      setPrintCtx(ctx);
      setPrintRows(rows);
      setPrintDoc(doc);
      setPrintOpen(true);
    } catch (e) {
      onNotify(e instanceof Error ? e.message : '无法读取打印数据');
    }
  }

  const pendingDocs = docs.filter((d) => d.status === 'pending_audit');
  const approvedDocs = docs.filter((d) => d.status === 'approved');

  return (
    <Box>
      <Box className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <Box>
          <Typography sx={{ fontSize: 22, fontWeight: 600 }}>{config.title}</Typography>
          <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mt: 0.3 }}>
            {config.direction === 'in' ? '入库：增加库存' : '出库：扣减库存'}
            {config.requireAudit ? ' · 保存后需审核生效' : ' · 保存即生效'}
            {' · 单号规则：'}前缀 + YYMMDD + 4 位流水
          </Typography>
        </Box>
        <Button size="small" variant="text" onClick={onBack}>返回</Button>
      </Box>

      <Tabs value={tab} onChange={(_, v: number) => setTab(v)} sx={{ mb: 2.5 }}>
        <Tab label="开单" />
        <Tab label={`待审核${pendingDocs.length ? `（${pendingDocs.length}）` : ''}`} />
        <Tab label="单据查询" />
      </Tabs>

      {tab === 0 && (
        <Box>
          <Box className="chat-panel p-4 mb-4">
            <Box className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <TextField size="small" type="date" label="单据日期" InputLabelProps={{ shrink: true }}
                value={date} onChange={(e) => setDate(e.target.value)} />
              <TextField size="small" select label="出库/入库仓库" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
                {warehouses.map((w) => <MenuItem key={w.id} value={w.id}>{w.name}</MenuItem>)}
              </TextField>
              {config.partnerKind !== 'none' && (
                <TextField size="small" select label={config.partnerLabel} value={partnerId} onChange={(e) => setPartnerId(e.target.value)}>
                  <MenuItem value="">请选择{config.partnerLabel}</MenuItem>
                  {partners.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
                </TextField>
              )}
              {config.requireDepartment && (
                <TextField size="small" select label="部门" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
                  <MenuItem value="">请选择部门</MenuItem>
                  {departments.map((d) => <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}
                </TextField>
              )}
              {(type === 'customer_return' || type === 'purchase_return') && (
                <TextField size="small" select label="关联原单据" value={sourceDocId} onChange={(e) => setSourceDocId(e.target.value)}>
                  <MenuItem value="">请选择原单据</MenuItem>
                  {approvedDocs.map((d) => <MenuItem key={d.id} value={d.id}>{d.no}（{d.date}）</MenuItem>)}
                </TextField>
              )}
              {config.ledger === 'receivable' && (
                <TextField size="small" label="实收金额（元）" value={received} onChange={(e) => setReceived(e.target.value)} />
              )}
            </Box>
          </Box>

          <Box className="chat-panel p-4">
            <Box className="flex flex-wrap items-center gap-2 mb-3">
              <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={() => setPicker('normal')}>添加商品(F2)</Button>
              {config.allowKit && (
                <Button size="small" variant="outlined" startIcon={<Inventory2OutlinedIcon />} onClick={() => setPicker('kit')}>材料套件(F3)</Button>
              )}
              {config.allowGift && (
                <Button size="small" variant="outlined" startIcon={<RedeemOutlinedIcon />} onClick={() => setPicker('gift')}>添加赠品</Button>
              )}
              <Box className="flex items-center gap-1.5 ml-1">
                <TextField size="small" placeholder="扫码或输入条码回车" value={scanCode}
                  onChange={(e) => setScanCode(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleScan()} sx={{ width: 190 }} />
                <Button size="small" variant="outlined" startIcon={<QrCodeScannerOutlinedIcon />} onClick={handleScan}>扫码</Button>
              </Box>
              <Box className="ml-auto flex items-center gap-2">
                <Button size="small" variant="text" onClick={() => setLines([])}>清空明细</Button>
                <Button size="small" variant="contained" startIcon={<SaveOutlinedIcon />} onClick={save}>保存(F5)</Button>
              </Box>
            </Box>

            {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

            <TableContainer>
              <Table size="small" sx={{ minWidth: 980 }}>
                <TableHead>
                  <TableRow>
                    <TableCell width={60}>序号</TableCell>
                    <TableCell>商品</TableCell>
                    <TableCell>规格型号</TableCell>
                    <TableCell width={70}>单位</TableCell>
                    <TableCell width={110}>单价</TableCell>
                    <TableCell width={100}>数量</TableCell>
                    <TableCell width={110} align="right">金额</TableCell>
                    <TableCell width={120}>批次号</TableCell>
                    <TableCell width={100}>货架</TableCell>
                    <TableCell width={150}>备注</TableCell>
                    <TableCell width={50} align="center">操作</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {lines.map((line, index) => {
                    const product = productById.get(line.productId);
                    const amount = line.isGift ? 0 : Math.round((yuanToMilli(line.price || '0') * qtyToMilli(line.qty || '0')) / 1000);
                    return (
                      <TableRow key={line.id}>
                        <TableCell>{index + 1}</TableCell>
                        <TableCell>
                          <Box className="flex items-center gap-1.5">
                            <Typography sx={{ fontSize: 13 }}>{product?.name ?? ''}</Typography>
                            {line.isGift && <Chip size="small" label="赠品" sx={{ height: 20, fontSize: 11 }} />}
                            {line.isKit && <Chip size="small" label="套件" sx={{ height: 20, fontSize: 11 }} />}
                          </Box>
                        </TableCell>
                        <TableCell>{product?.spec ?? ''}</TableCell>
                        <TableCell>{product?.unit ?? ''}</TableCell>
                        <TableCell>
                          <TextField size="small" value={line.price} disabled={line.isGift}
                            onChange={(e) => updateLine(line.id, { price: e.target.value })} sx={{ width: 92 }} />
                        </TableCell>
                        <TableCell>
                          <TextField size="small" value={line.qty}
                            onChange={(e) => updateLine(line.id, { qty: e.target.value })} sx={{ width: 88 }} />
                        </TableCell>
                        <TableCell align="right" sx={{ fontWeight: 500 }}>{formatMilliYuan(amount)}</TableCell>
                        <TableCell>
                          <TextField size="small" value={line.batchNo}
                            onChange={(e) => updateLine(line.id, { batchNo: e.target.value })} sx={{ width: 110 }} />
                        </TableCell>
                        <TableCell>
                          <TextField size="small" value={line.shelf}
                            onChange={(e) => updateLine(line.id, { shelf: e.target.value })} sx={{ width: 88 }} />
                        </TableCell>
                        <TableCell>
                          <TextField size="small" value={line.remark}
                            onChange={(e) => updateLine(line.id, { remark: e.target.value })} sx={{ width: 140 }} />
                        </TableCell>
                        <TableCell align="center">
                          <Tooltip title="删除该行">
                            <IconButton size="small" onClick={() => setLines((prev) => prev.filter((l) => l.id !== line.id))}>
                              <DeleteOutlineIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  {lines.length === 0 && (
                    <TableRow><TableCell colSpan={11} align="center" sx={{ py: 6, color: 'text.secondary' }}>
                      点击「添加商品(F2)」或扫码录入明细
                    </TableCell></TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>

            <Box className="grid grid-cols-1 lg:grid-cols-3 gap-3 mt-3 pt-3" sx={{ borderTop: `1px solid ${'rgba(0,0,0,.07)'}` }}>
              <Box>
                <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>合计数量</Typography>
                <Typography sx={{ fontSize: 18, fontWeight: 600 }}>{formatMilliQty(totalQty)}</Typography>
              </Box>
              <Box>
                <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>合计金额（元）</Typography>
                <Typography sx={{ fontSize: 18, fontWeight: 600 }}>{formatMilliYuan(totalAmount)}</Typography>
                <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{toChineseAmount(totalAmount)}</Typography>
              </Box>
              {config.ledger === 'receivable' && (
                <Box>
                  <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>本单应收 / 实收 / 余款</Typography>
                  <Typography sx={{ fontSize: 15, fontWeight: 600 }}>
                    {formatMilliYuan(totalAmount)} / {formatMilliYuan(receivedMilli)} / {formatMilliYuan(balanceMilli)}
                  </Typography>
                </Box>
              )}
              <Box className="md:col-span-3">
                <TextField size="small" fullWidth placeholder="备注" value={remark} onChange={(e) => setRemark(e.target.value)} />
              </Box>
            </Box>
          </Box>
        </Box>
      )}

      {tab === 1 && (
        <Box>
          <Typography sx={{ fontSize: 13, color: 'text.secondary', mb: 2 }}>
            审核通过后才会扣减/增加库存并记入往来帐款（销售单与顾客退货单启用审核流）。
          </Typography>
          <Box className="grid grid-cols-1 xl:grid-cols-2 gap-3">
            {pendingDocs.map((d) => (
              <Box key={d.id} className="chat-panel p-4">
                <Box className="flex items-start justify-between gap-2">
                  <Box className="min-w-0">
                    <Typography sx={{ fontSize: 15, fontWeight: 600 }}>{d.no}</Typography>
                    <Typography noWrap sx={{ fontSize: 12.5, color: 'text.secondary', mt: 0.4 }}>
                      {d.date} · {partners.find((p) => p.id === d.partnerId)?.name ?? '无往来单位'} · 制单 {d.operatorName}
                    </Typography>
                  </Box>
                  <Chip size="small" label="待审核" sx={{ height: 22, fontSize: 11 }} />
                </Box>
                <Box className="flex items-center gap-8 mt-3">
                  <Box>
                    <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>数量</Typography>
                    <Typography sx={{ fontSize: 16, fontWeight: 600 }}>{formatMilliQty(d.totalQtyMilli)}</Typography>
                  </Box>
                  <Box>
                    <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>金额（元）</Typography>
                    <Typography sx={{ fontSize: 16, fontWeight: 600 }}>{formatMilliYuan(d.totalAmountMilli)}</Typography>
                  </Box>
                </Box>
                <Box className="flex flex-wrap items-center gap-2 mt-3">
                  <Button size="small" variant="contained" startIcon={<CheckCircleOutlineRoundedIcon />}
                    sx={{ whiteSpace: 'nowrap' }} onClick={() => handleApprove(d)}>审核生效</Button>
                  <Button size="small" variant="text" startIcon={<BlockOutlinedIcon />}
                    sx={{ whiteSpace: 'nowrap' }} onClick={() => handleVoid(d)}>作废</Button>
                  <Button size="small" variant="text" startIcon={<PrintOutlinedIcon />}
                    sx={{ whiteSpace: 'nowrap' }} onClick={() => handlePrint(d)}>打印</Button>
                  <Button size="small" variant="text" sx={{ ml: 'auto', whiteSpace: 'nowrap' }} onClick={() => openDetail(d)}>查看明细</Button>
                </Box>
              </Box>
            ))}
          </Box>
          {pendingDocs.length === 0 && (
            <Box className="chat-panel p-8 text-center">
              <Typography sx={{ color: 'text.secondary', fontSize: 13 }}>暂无待审核单据</Typography>
            </Box>
          )}
        </Box>
      )}

      {tab === 2 && (
        <Box className="chat-panel p-4">
          <TableContainer>
            <Table size="small" sx={{ minWidth: 760 }}>
              <TableHead>
                <TableRow>
                  <TableCell>单号</TableCell><TableCell>日期</TableCell><TableCell>往来单位</TableCell>
                  <TableCell align="right">数量</TableCell><TableCell align="right">金额</TableCell>
                  <TableCell align="right">结转成本</TableCell><TableCell>状态</TableCell>
                  <TableCell width={70} align="center">操作</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {docs.map((d) => (
                  <TableRow key={d.id} hover onClick={() => openDetail(d)} sx={{ cursor: 'pointer' }}>
                    <TableCell sx={{ fontWeight: 500 }}>{d.no}</TableCell>
                    <TableCell>{d.date}</TableCell>
                    <TableCell>{partners.find((p) => p.id === d.partnerId)?.name ?? '—'}</TableCell>
                    <TableCell align="right">{formatMilliQty(d.totalQtyMilli)}</TableCell>
                    <TableCell align="right">{formatMilliYuan(d.totalAmountMilli)}</TableCell>
                    <TableCell align="right">{formatMilliYuan(d.totalCostMilli)}</TableCell>
                    <TableCell>
                      <Chip size="small" label={STATUS_LABEL[d.status]}
                        sx={{ height: 22, fontSize: 11, bgcolor: d.status === 'approved' ? 'rgba(46,125,91,.12)' : d.status === 'void' ? 'rgba(0,0,0,.08)' : undefined }} />
                    </TableCell>
                    <TableCell align="center" onClick={(e) => e.stopPropagation()}>
                      <Tooltip title="打印预览">
                        <IconButton size="small" onClick={() => handlePrint(d)}>
                          <PrintOutlinedIcon sx={{ fontSize: 17 }} />
                        </IconButton>
                      </Tooltip>
                    </TableCell>
                  </TableRow>
                ))}
                {docs.length === 0 && (
                  <TableRow><TableCell colSpan={8} align="center" sx={{ py: 6, color: 'text.secondary' }}>暂无单据</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
          <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 1.5 }}>点击任意一行可查看明细并进行审核或作废。</Typography>
        </Box>
      )}

      <ProductPickerDialog
        open={picker !== null}
        accountId={accountId}
        kitsOnly={picker === 'kit'}
        title={picker === 'kit' ? '选择材料套件' : picker === 'gift' ? '选择赠品' : '选择商品'}
        onClose={() => setPicker(null)}
        onConfirm={(picked) => addProducts(picked, picker === 'gift')}
      />

      <Dialog open={!!detailDoc} onClose={() => setDetailDoc(null)} maxWidth="md" fullWidth>
        <DialogTitle>{detailDoc?.no} 明细</DialogTitle>
        <DialogContent dividers>
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>商品</TableCell><TableCell>规格</TableCell><TableCell>单位</TableCell>
                  <TableCell align="right">数量</TableCell><TableCell align="right">单价</TableCell>
                  <TableCell align="right">金额</TableCell><TableCell align="right">成本</TableCell>
                  <TableCell>批次</TableCell><TableCell>备注</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {detailRows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>
                      {row.productName}
                      {row.isGift ? '（赠品）' : ''}
                      {row.isKitComponent ? '（套件子件）' : ''}
                    </TableCell>
                    <TableCell>{row.spec}</TableCell>
                    <TableCell>{row.unit}</TableCell>
                    <TableCell align="right">{formatMilliQty(row.qtyMilli)}</TableCell>
                    <TableCell align="right">{formatMilliYuan(row.priceMilli)}</TableCell>
                    <TableCell align="right">{formatMilliYuan(row.amountMilli)}</TableCell>
                    <TableCell align="right">{formatMilliYuan(row.costPriceMilli)}</TableCell>
                    <TableCell>{row.batchNo}</TableCell>
                    <TableCell>{row.remark}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </DialogContent>
        <DialogActions>
          {detailDoc?.status === 'pending_audit' && (
            <Button variant="contained" startIcon={<CheckCircleOutlineRoundedIcon />}
              onClick={async () => {
                if (!detailDoc) return;
                await handleApprove(detailDoc);
                setDetailDoc(null);
              }}>审核生效</Button>
          )}
          {detailDoc && detailDoc.status !== 'void' && (
            <Button color="error" startIcon={<BlockOutlinedIcon />}
              onClick={async () => {
                if (!detailDoc) return;
                await handleVoid(detailDoc);
                setDetailDoc(null);
              }}>作废单据</Button>
          )}
          {detailDoc && (
            <Button startIcon={<PrintOutlinedIcon />}
              onClick={() => {
                if (!detailDoc) return;
                void handlePrint(detailDoc);
              }}>打印</Button>
          )}
          <Button onClick={() => setDetailDoc(null)}>关闭</Button>
        </DialogActions>
      </Dialog>

      <PrintPreviewDialog
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        targetKey={type}
        accountId={accountId}
        context={printCtx ?? defaultPrintContext()}
        rows={printRows}
        fileName={printDoc?.no ?? config.title}
        onNotify={onNotify}
      />
    </Box>
  );
}
