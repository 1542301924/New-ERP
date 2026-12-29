import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  Divider, IconButton, MenuItem, TextField, Typography,
} from '@mui/material';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import QrCodeScannerOutlinedIcon from '@mui/icons-material/QrCodeScannerOutlined';
import PhotoCameraOutlinedIcon from '@mui/icons-material/PhotoCameraOutlined';
import SearchOutlinedIcon from '@mui/icons-material/SearchOutlined';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import RemoveRoundedIcon from '@mui/icons-material/RemoveRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import SaveOutlinedIcon from '@mui/icons-material/SaveOutlined';
import PrintOutlinedIcon from '@mui/icons-material/PrintOutlined';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import ExpandLessRoundedIcon from '@mui/icons-material/ExpandLessRounded';
import { db } from '../../db/database';
import { formatMilliQty, formatMilliYuan, qtyToMilli, yuanToMilli } from '../../db/money';
import { listByAccount } from '../../db/repositories/masterData';
import { DOCUMENT_CONFIG, createDocument, type DocumentItemInput } from '../../db/repositories/documents';
import { buildDocumentPrintContext } from '../../db/repositories/printContext';
import { toChineseAmount } from '../../utils/chineseAmount';
import type { Department, DocumentType, Operator, Partner, Product, StockDocument, Warehouse } from '../../db/types';
import { detectBarcodes, findExactByCode, findProductsByText, isBarcodeDetectionSupported } from '../../mobile/vision';
import { isBluetoothPrintSupported, printDocumentToThermalPrinter } from '../../mobile/thermalPrint';
import PrintPreviewDialog from '../../components/PrintPreviewDialog';
import { defaultPrintContext } from '../../print/render';
import type { PrintContext, PrintRow } from '../../print/fields';

interface Props {
  operator: Operator;
  initialType?: DocumentType;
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

/** 移动端高频单据类型（其余单据可在下拉中选用） */
const QUICK_TYPES: DocumentType[] = [
  'sales', 'purchase_in', 'dept_issue', 'production_in', 'stocktake_surplus', 'stocktake_loss',
];
const ALL_TYPES: DocumentType[] = [
  'sales', 'purchase_in', 'purchase_return', 'production_in', 'defect_rework',
  'customer_return', 'dept_issue', 'dept_return', 'stocktake_surplus', 'stocktake_loss',
];

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export default function MobileQuickOrderPage({ operator, initialType = 'sales', onNotify, onBack }: Props) {
  const accountId = operator.accountId;
  const [type, setType] = useState<DocumentType>(initialType);
  const config = DOCUMENT_CONFIG[type];
  const [date, setDate] = useState(today());
  const [warehouseId, setWarehouseId] = useState('');
  const [partnerId, setPartnerId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [received, setReceived] = useState('');
  const [remark, setRemark] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [lastDoc, setLastDoc] = useState<StockDocument | null>(null);

  const [products, setProducts] = useState<Product[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [partners, setPartners] = useState<Partner[]>([]);
  const [departments, setDepartments] = useState<{ id: string; name: string }[]>([]);
  const [keyword, setKeyword] = useState('');
  const [showPicker, setShowPicker] = useState(false);

  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanManual, setScanManual] = useState('');
  const [scanMessage, setScanMessage] = useState('');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const [photoOpen, setPhotoOpen] = useState(false);
  const [photoUrl, setPhotoUrl] = useState('');
  const [photoKeyword, setPhotoKeyword] = useState('');

  const [printCtx, setPrintCtx] = useState<PrintContext | null>(null);
  const [printRows, setPrintRows] = useState<PrintRow[]>([]);
  const [printOpen, setPrintOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [prods, whs, deps] = await Promise.all([
        listByAccount<Product>(db.products, accountId),
        listByAccount<Warehouse>(db.warehouses, accountId),
        listByAccount<Department>(db.departments, accountId),
      ]);
      if (cancelled) return;
      setProducts(prods.filter((p) => !p.disabled));
      setWarehouses(whs.filter((w) => w.enabled));
      setDepartments(deps);
      setWarehouseId((prev) => prev || whs[0]?.id || '');
    })();
    return () => { cancelled = true; };
  }, [accountId]);

  const partnersForType = useMemo(
    () => partners.filter((p) => config.partnerKind === 'supplier' ? p.kind === 'supplier' : p.kind === 'customer'),
    [partners, config.partnerKind],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const rows = await listByAccount<Partner>(db.partners, accountId);
      if (!cancelled) setPartners(rows);
    })();
    return () => { cancelled = true; };
  }, [accountId]);

  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const visibleProducts = useMemo(() => findProductsByText(products, keyword, 30), [products, keyword]);
  const totalQty = useMemo(() => lines.reduce((s, l) => s + qtyToMilli(l.qty || '0'), 0), [lines]);
  const totalAmount = useMemo(() => lines.reduce((s, l) => {
    if (l.isGift) return s;
    return s + Math.round((yuanToMilli(l.price || '0') * qtyToMilli(l.qty || '0')) / 1000);
  }, 0), [lines]);

  const defaultPrice = useCallback((product: Product) =>
    config.priceSource === 'sale' ? product.salePriceMilli : product.costPriceMilli,
  [config.priceSource]);

  const addProduct = useCallback((product: Product) => {
    const price = formatMilliYuan(defaultPrice(product), 4).replace(/0+$/, '').replace(/\.$/, '');
    setLines((prev) => {
      const exist = prev.find((l) => l.productId === product.id && !l.isGift);
      if (exist) {
        return prev.map((l) => l.id === exist.id
          ? { ...l, qty: formatMilliQty(qtyToMilli(l.qty || '0') + 1000) }
          : l);
      }
      return [...prev, {
        id: `${product.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        productId: product.id, qty: '1', price,
        batchNo: product.defaultBatchNo || '', shelf: product.shelf, remark: '',
        isGift: false, isKit: product.isKit,
      }];
    });
    onNotify(`已加入：${product.name}`);
  }, [defaultPrice, onNotify]);

  const handleBarcode = useCallback((code: string) => {
    const found = findExactByCode(products, code);
    if (!found) {
      onNotify(`未找到条码/编号「${code}」对应的商品`);
      return false;
    }
    addProduct(found);
    return true;
  }, [products, addProduct, onNotify]);

  /** 摄像头扫码：getUserMedia + 原生 BarcodeDetector（完全离线） */
  useEffect(() => {
    if (!scannerOpen) return;
    let cancelled = false;
    setScanMessage('');
    if (!isBarcodeDetectionSupported()) {
      setScanMessage('当前浏览器不支持离线条码识别，可在下方手动输入条码');
      return;
    }
    (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        scanTimerRef.current = window.setInterval(async () => {
          const video = videoRef.current;
          if (!video || video.readyState < 2 || cancelled) return;
          const codes = await detectBarcodes(video);
          if (codes.length > 0 && handleBarcode(codes[0])) {
            setScannerOpen(false);
          }
        }, 300);
      } catch {
        if (!cancelled) setScanMessage('无法打开摄像头，请检查权限，或使用下方手动输入');
      }
    })();
    return () => {
      cancelled = true;
      if (scanTimerRef.current !== null) { window.clearInterval(scanTimerRef.current); scanTimerRef.current = null; }
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, [scannerOpen, handleBarcode]);

  /** 拍照 / 图片识别：优先离线识别条码，未命中则给出本地商品候选确认 */
  async function handlePhoto(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    const url = URL.createObjectURL(file);
    setPhotoUrl(url);
    let barcodes: string[] = [];
    try {
      const bitmap = await createImageBitmap(file);
      barcodes = await detectBarcodes(bitmap);
      bitmap.close();
    } catch {
      barcodes = [];
    }
    const exact = barcodes.map((code) => findExactByCode(products, code)).filter((p): p is Product => p !== null);
    if (exact.length > 0) {
      exact.forEach((p) => addProduct(p));
      URL.revokeObjectURL(url);
      onNotify(`图片识别命中 ${exact.length} 件商品`);
      return;
    }
    setPhotoKeyword('');
    setPhotoOpen(true);
    onNotify(barcodes.length > 0 ? '图片中条码未匹配本地商品，请手动确认' : '未识别到条码，请从本地商品中确认');
  }

  function updateLine(id: string, patch: Partial<Line>) {
    setLines((prev) => prev.map((l) => l.id === id ? { ...l, ...patch } : l));
  }

  function stepQty(line: Line, delta: number) {
    const next = qtyToMilli(line.qty || '0') + delta * 1000;
    updateLine(line.id, { qty: formatMilliQty(Math.max(1000, next)) });
  }

  async function save() {
    if (saving) return;
    setError('');
    setSaving(true);
    try {
      if (lines.length === 0) throw new Error('请先扫码或选择商品');
      const items: DocumentItemInput[] = lines.map((l) => ({
        productId: l.productId,
        qtyMilli: qtyToMilli(l.qty || '0'),
        priceMilli: yuanToMilli(l.price || '0'),
        batchNo: l.batchNo,
        shelf: l.shelf,
        remark: l.remark,
        isGift: l.isGift,
        kitQty: l.isKit ? qtyToMilli(l.qty || '0') : undefined,
      }));
      const doc = await createDocument({
        accountId, type, date, warehouseId,
        partnerId: partnerId || undefined,
        departmentId: departmentId || undefined,
        operatorId: operator.id, operatorName: operator.displayName,
        remark, receivedAmountMilli: yuanToMilli(received || '0'),
        items,
      });
      setLines([]);
      setRemark('');
      setReceived('');
      setLastDoc(doc);
      onNotify(`${config.title} ${doc.no} 已保存${doc.status === 'pending_audit' ? '，待审核生效' : '并已生效'}`);
    } catch (e) {
      const message = e instanceof Error ? e.message : '保存失败';
      setError(message);
      // 必填项（客户 / 部门）在折叠区时，自动展开方便用户补齐
      if (/请选择/.test(message)) setShowPicker(true);
      onNotify(message);
    } finally {
      setSaving(false);
    }
  }

  /** 打印小票：优先蓝牙热敏，不支持则降级为打印预览 */
  async function handlePrintReceipt() {
    if (!lastDoc) return;
    const result = await printDocumentToThermalPrinter(lastDoc.id);
    if (result.ok) {
      onNotify(result.message);
      return;
    }
    if (result.reason === 'cancelled') {
      onNotify(result.message);
      return;
    }
    try {
      const { ctx, rows } = await buildDocumentPrintContext(lastDoc.id);
      setPrintCtx(ctx);
      setPrintRows(rows);
      setPrintOpen(true);
      onNotify(result.reason === 'unsupported'
        ? '当前浏览器不支持蓝牙打印，已打开打印预览（可系统打印或导出 PDF）'
        : `蓝牙打印不可用（${result.message}），已切换打印预览`);
    } catch (e) {
      onNotify(e instanceof Error ? e.message : '无法读取打印数据');
    }
  }

  return (
    <Box sx={{ pb: 16 }}>
      {/* 顶部返回 + 单据类型 */}
      <Box className="flex items-center gap-1 mb-2">
        <IconButton size="small" onClick={onBack} aria-label="返回">
          <ArrowBackRoundedIcon />
        </IconButton>
        <Typography sx={{ fontSize: 15, fontWeight: 600, flex: 1 }}>选择单据类型</Typography>
        <Chip size="small" label="离线可用" variant="outlined" sx={{ height: 24, fontSize: 11 }} />
      </Box>

      <Box className="flex gap-1 overflow-x-auto pb-1 mb-2" sx={{ scrollbarWidth: 'none' }}>
        {QUICK_TYPES.map((t) => (
          <Chip key={t} size="small" clickable label={DOCUMENT_CONFIG[t].title}
            color={type === t ? 'primary' : 'default'}
            variant={type === t ? 'filled' : 'outlined'}
            onClick={() => { setType(t); setPartnerId(''); setDepartmentId(''); }}
            sx={{ flexShrink: 0, height: 32, fontSize: 12 }} />
        ))}
      </Box>
      <TextField select size="small" fullWidth label="更多单据类型" value={type}
        onChange={(e) => { setType(e.target.value as DocumentType); setPartnerId(''); setDepartmentId(''); }}
        sx={{ mb: 2 }}>
        {ALL_TYPES.map((t) => <MenuItem key={t} value={t}>{DOCUMENT_CONFIG[t].title}</MenuItem>)}
      </TextField>

      {/* 单据头（可折叠，默认收起节省屏幕） */}
      <Box className="chat-panel p-3 mb-2">
        <Box className="flex items-center justify-between" onClick={() => setShowPicker((v) => !v)}>
          <Typography sx={{ fontSize: 13.5, fontWeight: 600 }}>
            单据信息 · {warehouses.find((w) => w.id === warehouseId)?.name ?? '仓库'}
            {partnersForType.find((p) => p.id === partnerId)
              ? ` · ${partnersForType.find((p) => p.id === partnerId)?.name}`
              : config.partnerKind !== 'none' ? ` · 未选${config.partnerLabel}` : ''}
            {config.requireDepartment && !departmentId ? ' · 未选部门' : ''}
          </Typography>
          {showPicker ? <ExpandLessRoundedIcon fontSize="small" /> : <ExpandMoreRoundedIcon fontSize="small" />}
        </Box>
        {showPicker && (
          <Box className="grid grid-cols-1 gap-2 mt-3">
            <TextField size="small" type="date" label="单据日期" InputLabelProps={{ shrink: true }}
              value={date} onChange={(e) => setDate(e.target.value)} />
            <TextField size="small" select label="仓库" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
              {warehouses.map((w) => <MenuItem key={w.id} value={w.id}>{w.name}</MenuItem>)}
            </TextField>
            {config.partnerKind !== 'none' && (
              <TextField size="small" select label={config.partnerLabel} value={partnerId} onChange={(e) => setPartnerId(e.target.value)}>
                <MenuItem value="">不指定{config.partnerLabel}</MenuItem>
                {partnersForType.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
              </TextField>
            )}
            {config.requireDepartment && (
              <TextField size="small" select label="部门" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
                <MenuItem value="">请选择部门</MenuItem>
                {departments.map((d) => <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}
              </TextField>
            )}
            {config.ledger === 'receivable' && (
              <TextField size="small" label="实收金额（元）" value={received} onChange={(e) => setReceived(e.target.value)} />
            )}
            <TextField size="small" label="整单备注" value={remark} onChange={(e) => setRemark(e.target.value)} />
          </Box>
        )}
      </Box>

      {/* 扫码 / 拍照识别 主操作区 */}
      <Box className="chat-panel p-3 mb-2">
        <Box className="grid grid-cols-2 gap-2 mb-2">
          <Button variant="contained" fullWidth startIcon={<QrCodeScannerOutlinedIcon />}
            onClick={() => setScannerOpen(true)} sx={{ minHeight: 46 }}>
            摄像头扫码
          </Button>
          <Button variant="outlined" fullWidth startIcon={<PhotoCameraOutlinedIcon />}
            onClick={() => photoInputRef.current?.click()} sx={{ minHeight: 46 }}>
            拍照识别
          </Button>
        </Box>
        <input ref={photoInputRef} type="file" accept="image/*" capture="environment"
          style={{ display: 'none' }} onChange={handlePhoto} />
        <TextField size="small" fullWidth placeholder="输入条码 / 商品名搜索"
          value={keyword} onChange={(e) => setKeyword(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && keyword.trim()) {
              const exact = findExactByCode(products, keyword);
              if (exact) { addProduct(exact); setKeyword(''); }
            }
          }}
          InputProps={{ startAdornment: <SearchOutlinedIcon fontSize="small" sx={{ mr: 1, color: 'text.secondary' }} /> }}
        />
        {keyword.trim() && (
          <Box className="mt-2" sx={{ maxHeight: 240, overflow: 'auto' }}>
            {visibleProducts.map((p) => (
              <Box key={p.id} className="flex items-center gap-2 py-2 px-1"
                sx={{ borderBottom: `1px solid var(--chat-border)`, cursor: 'pointer' }}
                onClick={() => { addProduct(p); setKeyword(''); }}>
                <Box className="min-w-0 flex-1">
                  <Typography noWrap sx={{ fontSize: 13.5, fontWeight: 500 }}>{p.name}</Typography>
                  <Typography noWrap sx={{ fontSize: 11.5, color: 'text.secondary' }}>
                    {p.code} · {p.spec || p.unit} · ¥{formatMilliYuan(defaultPrice(p))}
                  </Typography>
                </Box>
                <AddRoundedIcon fontSize="small" />
              </Box>
            ))}
            {visibleProducts.length === 0 && (
              <Typography sx={{ py: 3, textAlign: 'center', fontSize: 13, color: 'text.secondary' }}>没有匹配的商品</Typography>
            )}
          </Box>
        )}
      </Box>

      {/* 明细卡片 */}
      <Box className="chat-panel p-3">
        <Box className="flex items-center justify-between mb-2">
          <Typography sx={{ fontSize: 14, fontWeight: 600 }}>商品明细（{lines.length}）</Typography>
          {lines.length > 0 && (
            <Button size="small" variant="text" onClick={() => setLines([])} sx={{ minHeight: 32 }}>清空</Button>
          )}
        </Box>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {lines.map((line) => {
          const p = productById.get(line.productId);
          const amount = line.isGift ? 0 : Math.round((yuanToMilli(line.price || '0') * qtyToMilli(line.qty || '0')) / 1000);
          return (
            <Box key={line.id} sx={{ py: 1.5, borderTop: `1px solid var(--chat-border)` }}>
              <Box className="flex items-start gap-1">
                <Box className="min-w-0 flex-1">
                  <Typography sx={{ fontSize: 14, fontWeight: 500 }}>
                    {p?.name ?? ''}
                    {line.isGift && <Chip size="small" label="赠品" sx={{ ml: 1, height: 18, fontSize: 10 }} />}
                    {line.isKit && <Chip size="small" label="套件" sx={{ ml: 1, height: 18, fontSize: 10 }} />}
                  </Typography>
                  <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>
                    {p?.code} · {p?.spec || p?.unit}
                  </Typography>
                </Box>
                <IconButton size="small" aria-label="删除明细行"
                  onClick={() => setLines((prev) => prev.filter((l) => l.id !== line.id))}>
                  <DeleteOutlineRoundedIcon fontSize="small" />
                </IconButton>
              </Box>
              <Box className="flex items-center gap-2 mt-1.5">
                <Box className="flex items-center" sx={{ border: '1px solid var(--chat-border)', borderRadius: 2 }}>
                  <IconButton size="small" onClick={() => stepQty(line, -1)} aria-label="减少数量"><RemoveRoundedIcon fontSize="small" /></IconButton>
                  <TextField size="small" value={line.qty} inputProps={{ inputMode: 'decimal', style: { width: 52, textAlign: 'center' } }}
                    onChange={(e) => updateLine(line.id, { qty: e.target.value })} variant="standard" />
                  <IconButton size="small" onClick={() => stepQty(line, 1)} aria-label="增加数量"><AddRoundedIcon fontSize="small" /></IconButton>
                </Box>
                <TextField size="small" label="单价" disabled={line.isGift} value={line.price}
                  inputProps={{ inputMode: 'decimal' }}
                  onChange={(e) => updateLine(line.id, { price: e.target.value })} sx={{ width: 100 }} />
                <Typography sx={{ ml: 'auto', fontSize: 14, fontWeight: 600 }}>¥{formatMilliYuan(amount)}</Typography>
              </Box>
            </Box>
          );
        })}
        {lines.length === 0 && (
          <Typography sx={{ py: 5, textAlign: 'center', color: 'text.secondary', fontSize: 13 }}>
            点击「摄像头扫码」或「拍照识别」，也可输入商品名选择
          </Typography>
        )}
      </Box>

      {/* 底部固定结算栏 */}
      <Box sx={{
        position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: 10,
        bgcolor: 'background.paper', borderTop: '1px solid var(--chat-border)',
        px: 2, pt: 1.5, pb: 'calc(12px + env(safe-area-inset-bottom))',
      }}>
        <Box className="flex items-center justify-between mb-1.5">
          <Box>
            <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>
              合计 {formatMilliQty(totalQty)} {config.title}
            </Typography>
            <Typography sx={{ fontSize: 22, fontWeight: 600, lineHeight: 1.2 }}>¥{formatMilliYuan(totalAmount)}</Typography>
          </Box>
          <Typography sx={{ fontSize: 11.5, color: 'text.secondary', maxWidth: 160, textAlign: 'right' }}>
            {toChineseAmount(totalAmount)}
          </Typography>
        </Box>
        <Box className="flex gap-2">
          <Button variant="outlined" startIcon={<PrintOutlinedIcon />} disabled={!lastDoc}
            onClick={handlePrintReceipt} sx={{ flex: 1, minHeight: 44 }}>
            {isBluetoothPrintSupported() ? '蓝牙小票' : '打印小票'}
          </Button>
          <Button variant="contained" startIcon={<SaveOutlinedIcon />} disabled={saving}
            onClick={save} sx={{ flex: 1.5, minHeight: 44 }}>
            {saving ? '保存中…' : '保存单据'}
          </Button>
        </Box>
      </Box>

      {/* 摄像头扫码弹窗 */}
      <Dialog open={scannerOpen} onClose={() => setScannerOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>摄像头扫码（离线）</DialogTitle>
        <DialogContent>
          <video ref={videoRef} playsInline muted
            style={{ width: '100%', borderRadius: 12, background: '#000', aspectRatio: '4 / 3', objectFit: 'cover' }} />
          {scanMessage && <Alert severity="info" sx={{ mt: 2 }}>{scanMessage}</Alert>}
          <Divider sx={{ my: 2 }} />
          <Box className="flex gap-1">
            <TextField size="small" fullWidth placeholder="手动输入条码" value={scanManual}
              onChange={(e) => setScanManual(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && handleBarcode(scanManual)) { setScanManual(''); setScannerOpen(false); }
              }} />
            <Button size="small" variant="contained" onClick={() => {
              if (handleBarcode(scanManual)) { setScanManual(''); setScannerOpen(false); }
            }}>加入</Button>
          </Box>
        </DialogContent>
        <DialogActions><Button onClick={() => setScannerOpen(false)}>关闭</Button></DialogActions>
      </Dialog>

      {/* 拍照识别候选确认弹窗 */}
      <Dialog open={photoOpen} onClose={() => setPhotoOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>确认识别结果</DialogTitle>
        <DialogContent>
          {photoUrl && <img src={photoUrl} alt="拍摄的商品图片" style={{ width: '100%', borderRadius: 10 }} />}
          <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mt: 1.5, mb: 1 }}>
            离线模式不依赖云端 OCR，请点选图片对应商品加入单据：
          </Typography>
          <TextField size="small" fullWidth placeholder="搜索商品名称 / 编号" value={photoKeyword}
            onChange={(e) => setPhotoKeyword(e.target.value)} sx={{ mb: 1 }} />
          <Box sx={{ maxHeight: 260, overflow: 'auto' }}>
            {findProductsByText(products, photoKeyword, 30).map((p) => (
              <Box key={p.id} className="flex items-center gap-2 py-1.5"
                sx={{ borderBottom: '1px solid var(--chat-border)', cursor: 'pointer' }}
                onClick={() => { addProduct(p); setPhotoOpen(false); setPhotoKeyword(''); }}>
                <Typography sx={{ fontSize: 13, flex: 1 }}>{p.name}</Typography>
                <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{p.code}</Typography>
                <AddRoundedIcon fontSize="small" />
              </Box>
            ))}
          </Box>
          {products.length === 0 && (
            <Typography sx={{ py: 2, textAlign: 'center', color: 'text.secondary' }}>暂无商品资料</Typography>
          )}
        </DialogContent>
        <DialogActions><Button onClick={() => { setPhotoOpen(false); setPhotoKeyword(''); }}>关闭</Button></DialogActions>
      </Dialog>

      <PrintPreviewDialog
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        targetKey={lastDoc?.type ?? type}
        accountId={accountId}
        context={printCtx ?? defaultPrintContext()}
        rows={printRows}
        fileName={lastDoc?.no ?? config.title}
        onNotify={onNotify}
      />
    </Box>
  );
}
