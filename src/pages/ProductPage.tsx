import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, IconButton, MenuItem, Paper, Table, TableBody, TableCell,
  TableContainer, TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import BlockOutlinedIcon from '@mui/icons-material/BlockOutlined';
import FileDownloadOutlinedIcon from '@mui/icons-material/FileDownloadOutlined';
import QrCodeScannerOutlinedIcon from '@mui/icons-material/QrCodeScannerOutlined';
import SearchOutlinedIcon from '@mui/icons-material/SearchOutlined';
import { db } from '../db/database';
import { formatMilliQty, formatMilliYuan, qtyToMilli, yuanToMilli } from '../db/money';
import {
  createCategory, createProduct, findProductByBarcode, getStockSummary,
  listByAccount, setProductDisabled, updateProduct,
} from '../db/repositories/masterData';
import type { Category, Operator, Product, Warehouse } from '../db/types';
import { CHAT_COLORS } from '../theme';

interface Props {
  operator: Operator;
  onNotify: (text: string) => void;
  onBack: () => void;
}

const EMPTY_FORM = {
  code: '', name: '', categoryId: '', warehouseId: '', shelf: '', unit: '件', spec: '',
  productPartsNo: '', color: '', barcode: '', minStock: '0', costPrice: '0', salePrice: '0',
  isGift: false, disabled: false, privateFlag: false, batchEnabled: false, defaultBatchNo: '',
  productionDate: '', expiryDate: '', costMethod: 'weighted_average' as 'weighted_average' | 'fifo',
};

export default function ProductPage({ operator, onNotify, onBack }: Props) {
  const accountId = operator.accountId;
  const [categories, setCategories] = useState<Category[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [stocks, setStocks] = useState<Map<string, { qtyMilli: number }>>(new Map());
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [keyword, setKeyword] = useState('');
  const [showDisabled, setShowDisabled] = useState(false);
  const [showImage, setShowImage] = useState(false);
  const [scanCode, setScanCode] = useState('');
  const [revision, setRevision] = useState(0);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [categoryDialog, setCategoryDialog] = useState(false);
  const [catName, setCatName] = useState('');
  const [catPrefix, setCatPrefix] = useState('');

  const refresh = useCallback(() => setRevision((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [cats, whs, prods, stockMap] = await Promise.all([
        listByAccount<Category>(db.categories, accountId),
        listByAccount<Warehouse>(db.warehouses, accountId),
        listByAccount<Product>(db.products, accountId),
        getStockSummary(accountId),
      ]);
      if (cancelled) return;
      setCategories(cats.sort((a, b) => a.sortOrder - b.sortOrder));
      setWarehouses(whs);
      setProducts(prods.sort((a, b) => a.code.localeCompare(b.code)));
      setStocks(stockMap);
    })();
    return () => { cancelled = true; };
  }, [accountId, revision]);

  const visibleProducts = useMemo(() => products.filter((p) => {
    if (!showDisabled && p.disabled) return false;
    if (selectedCategory !== 'all' && p.categoryId !== selectedCategory) return false;
    if (keyword.trim()) {
      const k = keyword.trim().toLowerCase();
      return [p.code, p.name, p.barcode, p.spec, p.productPartsNo].some((v) => v.toLowerCase().includes(k));
    }
    return true;
  }), [products, showDisabled, selectedCategory, keyword]);

  const totalStockMilli = visibleProducts.reduce((sum, p) => sum + (stocks.get(p.id)?.qtyMilli ?? 0), 0);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'F6') {
        event.preventDefault();
        document.getElementById('product-search')?.focus();
      }
      if (event.key === 'F2' && !dialogOpen) {
        event.preventDefault();
        openCreate();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dialogOpen, categories, warehouses]);

  function openCreate() {
    setEditing(null);
    setForm({ ...EMPTY_FORM, categoryId: categories[0]?.id ?? '', warehouseId: warehouses[0]?.id ?? '' });
    setFormError('');
    setDialogOpen(true);
  }

  function openEdit(product: Product) {
    setEditing(product);
    setForm({
      code: product.code, name: product.name, categoryId: product.categoryId,
      warehouseId: product.warehouseId, shelf: product.shelf, unit: product.unit, spec: product.spec,
      productPartsNo: product.productPartsNo, color: product.color, barcode: product.barcode,
      minStock: formatMilliQty(product.minStockMilli), costPrice: formatMilliYuan(product.costPriceMilli, 4).replace(/0+$/, '').replace(/\.$/, ''),
      salePrice: formatMilliYuan(product.salePriceMilli, 4).replace(/0+$/, '').replace(/\.$/, ''),
      isGift: product.isGift, disabled: product.disabled, privateFlag: product.privateFlag,
      batchEnabled: product.batchEnabled, defaultBatchNo: product.defaultBatchNo,
      productionDate: product.productionDate, expiryDate: product.expiryDate, costMethod: product.costMethod,
    });
    setFormError('');
    setDialogOpen(true);
  }

  async function handleSave() {
    try {
      const payload = {
        name: form.name, categoryId: form.categoryId, warehouseId: form.warehouseId,
        shelf: form.shelf, unit: form.unit, spec: form.spec, productPartsNo: form.productPartsNo,
        color: form.color, barcode: form.barcode,
        minStockMilli: qtyToMilli(form.minStock || '0'),
        costPriceMilli: yuanToMilli(form.costPrice || '0'),
        salePriceMilli: yuanToMilli(form.salePrice || '0'),
        isGift: form.isGift, disabled: form.disabled, privateFlag: form.privateFlag,
        imageDataUrl: editing?.imageDataUrl ?? '',
        batchEnabled: form.batchEnabled, defaultBatchNo: form.defaultBatchNo,
        productionDate: form.productionDate, expiryDate: form.expiryDate,
        costMethod: form.costMethod,
      };
      if (editing) {
        await updateProduct({ ...editing, ...payload }, operator.id, operator.displayName);
        onNotify(`已保存商品「${payload.name}」`);
      } else {
        const created = await createProduct(accountId, { ...payload, code: form.code || undefined }, operator.id, operator.displayName);
        onNotify(`已新增商品「${created.code} ${created.name}」`);
      }
      setDialogOpen(false);
      refresh();
    } catch (error) {
      setFormError(error instanceof Error ? error.message : '保存失败');
    }
  }

  async function handleScan() {
    const found = await findProductByBarcode(accountId, scanCode);
    if (!found) {
      onNotify('未找到该条码对应的商品，可在新增商品时录入条码');
      return;
    }
    setKeyword(found.barcode);
    onNotify(`扫码命中：${found.code} ${found.name}`);
    setScanCode('');
  }

  async function handleToggleDisabled(product: Product) {
    await setProductDisabled(product.id, !product.disabled, operator.id, operator.displayName);
    onNotify(product.disabled ? `已启用「${product.name}」` : `已禁用「${product.name}」`);
    refresh();
  }

  async function handleAddCategory() {
    try {
      const created = await createCategory(accountId, catName, catPrefix, null, operator.id, operator.displayName);
      onNotify(`已新增类别「${created.name}」，编号前缀 ${created.codePrefix}`);
      setCategoryDialog(false);
      setCatName(''); setCatPrefix('');
      refresh();
    } catch (error) {
      onNotify(error instanceof Error ? error.message : '新增类别失败');
    }
  }

  function exportCsv() {
    const headers = ['商品编号', '商品名称', '所在货架', '商品类别', '单位', '产品规格', '最低库存', '当前库存', '赠品', '禁用', '私密'];
    const rows = visibleProducts.map((p) => [
      p.code, p.name, p.shelf, categories.find((c) => c.id === p.categoryId)?.name ?? '', p.unit, p.spec,
      formatMilliQty(p.minStockMilli), formatMilliQty(stocks.get(p.id)?.qtyMilli ?? 0),
      p.isGift ? '是' : '否', p.disabled ? '是' : '否', p.privateFlag ? '是' : '否',
    ]);
    const csv = [headers, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = '商品信息表.csv'; a.click();
    URL.revokeObjectURL(url);
    onNotify('已导出商品信息表.csv');
  }

  const activeCategory = categories.find((c) => c.id === selectedCategory);

  return (
    <Box className="flex flex-col lg:flex-row gap-4 h-full min-h-0">
      {/* 左侧商品类别树（对应图 1，窄屏改为类别下拉） */}
      <Paper elevation={0} className="chat-panel hidden lg:flex" sx={{ width: 210, flexShrink: 0, p: 1.5, flexDirection: 'column' }}>
        <Typography sx={{ fontSize: 13, fontWeight: 600, px: 0.5 }}>商品类别</Typography>
        <TextField size="small" placeholder="搜索类别名称" sx={{ my: 1 }} />
        <Box className="flex-1 overflow-auto">
          <button className={`chat-nav-item ${selectedCategory === 'all' ? 'active' : ''}`} onClick={() => setSelectedCategory('all')}>
            所有类别
          </button>
          {categories.map((c) => (
            <button key={c.id} className={`chat-nav-item ${selectedCategory === c.id ? 'active' : ''}`} onClick={() => setSelectedCategory(c.id)}>
              <span className="truncate">{c.name}</span>
            </button>
          ))}
        </Box>
        <Button size="small" variant="outlined" startIcon={<AddIcon />} onClick={() => setCategoryDialog(true)} sx={{ mt: 1 }}>新增类别</Button>
        <Typography variant="caption" color="text.secondary" sx={{ mt: 1.2, lineHeight: 1.6 }}>
          新增类别时设置编号前缀，商品编号按「前缀 + 6 位流水」自动生成。
        </Typography>
      </Paper>

      {/* 商品列表（对应图 1） */}
      <Paper elevation={0} className="chat-panel" sx={{ flex: 1, minWidth: 0, p: 2.5, display: 'flex', flexDirection: 'column' }}>
        <Box className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <Box className="flex items-center gap-2">
            <Typography sx={{ fontSize: 18, fontWeight: 600 }}>商品管理</Typography>
            <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{visibleProducts.length} 条</Typography>
          </Box>
          <Box className="flex items-center gap-1">
            <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={openCreate}>新增商品</Button>
            <Button size="small" variant="text" onClick={onBack}>退出</Button>
          </Box>
        </Box>

        <Box className="flex flex-wrap items-center gap-2 mb-2.5">
          <TextField id="product-search" size="small" placeholder="搜索编号、名称、条码、规格（F6）" value={keyword}
            onChange={(e) => setKeyword(e.target.value)} sx={{ flex: '1 1 210px', minWidth: 160 }}
            InputProps={{ endAdornment: <SearchOutlinedIcon fontSize="small" /> }} />
          <TextField id="barcode-input" size="small" placeholder="扫码或输入条码回车" value={scanCode} onChange={(e) => setScanCode(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleScan()} sx={{ flex: '0 1 150px', minWidth: 120 }} />
          <Button size="small" variant="outlined" onClick={handleScan} sx={{ flexShrink: 0 }}>扫码带出</Button>
        </Box>

        <Box className="flex items-center gap-1 mb-2.5 overflow-x-auto" sx={{ whiteSpace: 'nowrap' }}>
          <TextField size="small" select value={selectedCategory} onChange={(e) => setSelectedCategory(e.target.value)}
            sx={{ width: 130, flexShrink: 0, display: { xs: 'inline-flex', lg: 'none' } }}>
            <MenuItem value="all">所有类别</MenuItem>
            {categories.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
          </TextField>
          <Button size="small" variant="text" startIcon={<EditOutlinedIcon />} disabled={!editing}
            onClick={() => editing && openEdit(editing)}>修改</Button>
          <Button size="small" variant="text" startIcon={<BlockOutlinedIcon />}>删除</Button>
          <Button size="small" variant="text" startIcon={<FileDownloadOutlinedIcon />} onClick={exportCsv}>导出</Button>
          <Button size="small" variant="text" onClick={() => onNotify('Excel 导入将在 M2 开放')}>导入</Button>
          <Button size="small" variant="text" onClick={() => onNotify('商品打印与标签模板将在 M3 开放')}>打印</Button>
          <Button size="small" variant="text" startIcon={<QrCodeScannerOutlinedIcon />} onClick={() => document.getElementById('barcode-input')?.focus()}>条码</Button>
          <FormControlLabel control={<Checkbox size="small" checked={showDisabled} onChange={(e) => setShowDisabled(e.target.checked)} />} label="显示禁用商品" sx={{ ml: 1 }} />
          <FormControlLabel control={<Checkbox size="small" checked={showImage} onChange={(e) => setShowImage(e.target.checked)} />} label="单击显示图片" />
        </Box>

        <TableContainer sx={{ flex: 1 }}>
          <Table size="small" stickyHeader sx={{ minWidth: 1080 }}>
            <TableHead>
              <TableRow>
                <TableCell>商品编号</TableCell><TableCell>商品名称</TableCell><TableCell>所在货架</TableCell>
                <TableCell>商品类别</TableCell><TableCell>单位</TableCell><TableCell>产品规格</TableCell>
                <TableCell align="right">最低库存</TableCell><TableCell align="right">当前库存</TableCell>
                <TableCell align="center">赠品</TableCell><TableCell align="center">禁用</TableCell>
                <TableCell align="center">私密</TableCell><TableCell align="center">操作</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {visibleProducts.map((p) => {
                const qty = stocks.get(p.id)?.qtyMilli ?? 0;
                return (
                  <TableRow key={p.id} hover selected={editing?.id === p.id}
                    onClick={() => { setEditing(p); if (showImage) onNotify(p.imageDataUrl ? '已显示商品图片' : '该商品暂未上传图片'); }}>
                    <TableCell>{p.code}</TableCell>
                    <TableCell>{p.name}</TableCell>
                    <TableCell>{p.shelf}</TableCell>
                    <TableCell>{categories.find((c) => c.id === p.categoryId)?.name ?? ''}</TableCell>
                    <TableCell>{p.unit}</TableCell>
                    <TableCell>{p.spec}</TableCell>
                    <TableCell align="right">{formatMilliQty(p.minStockMilli)}</TableCell>
                    <TableCell align="right" sx={{ color: qty < 0 ? 'error.main' : 'text.primary', fontWeight: 600 }}>{formatMilliQty(qty)}</TableCell>
                    <TableCell align="center"><Checkbox size="small" checked={p.isGift} disabled /></TableCell>
                    <TableCell align="center"><Checkbox size="small" checked={p.disabled} disabled /></TableCell>
                    <TableCell align="center"><Checkbox size="small" checked={p.privateFlag} disabled /></TableCell>
                    <TableCell align="center">
                      <Tooltip title={p.disabled ? '启用' : '禁用'}>
                        <IconButton size="small" onClick={(e) => { e.stopPropagation(); handleToggleDisabled(p); }}>
                          <BlockOutlinedIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    </TableCell>
                  </TableRow>
                );
              })}
              {visibleProducts.length === 0 && (
                <TableRow><TableCell colSpan={12} align="center" sx={{ py: 6, color: 'text.secondary' }}>暂无商品数据，点击「增加」新增商品</TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>

        <Box className="flex items-center gap-4 pt-3" sx={{ fontSize: 13, borderTop: `1px solid ${CHAT_COLORS.border}` }}>
          <Typography variant="body2" color="text.secondary">商品合计：<b style={{ color: CHAT_COLORS.ink }}>{visibleProducts.length}</b></Typography>
          <Typography variant="body2" color="text.secondary">当前库存合计：<Box component="span" sx={{ fontWeight: 600, color: totalStockMilli < 0 ? 'error.main' : 'text.primary' }}>{formatMilliQty(totalStockMilli)}</Box></Typography>
          {activeCategory && <Typography variant="caption" color="text.secondary" sx={{ ml: 'auto' }}>当前类别：{activeCategory.name}（前缀 {activeCategory.codePrefix}）</Typography>}
        </Box>
      </Paper>

      {/* 商品新增/修改弹窗 */}
      <Dialog open={dialogOpen} onClose={() => setDialogOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle>{editing ? '修改商品' : '增加商品'}</DialogTitle>
        <DialogContent dividers>
          {formError && <Alert severity="error" sx={{ mb: 2 }}>{formError}</Alert>}
          <Box className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <TextField size="small" label="商品编号" value={form.code} disabled={!!editing}
              helperText={editing ? '编号不可修改' : `留空自动生成：${activeCategory?.codePrefix || categories.find((c) => c.id === form.categoryId)?.codePrefix || '分类前缀'} + 6 位流水`}
              onChange={(e) => setForm({ ...form, code: e.target.value })} />
            <TextField size="small" required label="商品名称" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <TextField size="small" select label="商品类别" value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
              {categories.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}（{c.codePrefix}）</MenuItem>)}
            </TextField>
            <TextField size="small" select label="默认仓库" value={form.warehouseId} onChange={(e) => setForm({ ...form, warehouseId: e.target.value })}>
              {warehouses.map((w) => <MenuItem key={w.id} value={w.id}>{w.name}</MenuItem>)}
            </TextField>
            <TextField size="small" label="所在货架" value={form.shelf} onChange={(e) => setForm({ ...form, shelf: e.target.value })} />
            <TextField size="small" label="单位" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} />
            <TextField size="small" label="产品规格" value={form.spec} onChange={(e) => setForm({ ...form, spec: e.target.value })} />
            <TextField size="small" label="产品料号" value={form.productPartsNo} onChange={(e) => setForm({ ...form, productPartsNo: e.target.value })} />
            <TextField size="small" label="颜色" value={form.color} onChange={(e) => setForm({ ...form, color: e.target.value })} />
            <TextField size="small" label="条码" value={form.barcode} onChange={(e) => setForm({ ...form, barcode: e.target.value })} />
            <TextField size="small" label="最低库存" value={form.minStock} onChange={(e) => setForm({ ...form, minStock: e.target.value })} />
            <TextField size="small" label="进货价（元）" value={form.costPrice} onChange={(e) => setForm({ ...form, costPrice: e.target.value })} />
            <TextField size="small" label="销售单价（元）" value={form.salePrice} onChange={(e) => setForm({ ...form, salePrice: e.target.value })} />
            <TextField size="small" select label="成本核算方式" value={form.costMethod}
              onChange={(e) => setForm({ ...form, costMethod: e.target.value as 'weighted_average' | 'fifo' })}>
              <MenuItem value="weighted_average">移动加权平均</MenuItem>
              <MenuItem value="fifo">批次先进先出（FIFO）</MenuItem>
            </TextField>
            <FormControlLabel control={<Checkbox size="small" checked={form.batchEnabled} onChange={(e) => setForm({ ...form, batchEnabled: e.target.checked })} />} label="启用批次管理" />
            <TextField size="small" label="默认批次号" value={form.defaultBatchNo} onChange={(e) => setForm({ ...form, defaultBatchNo: e.target.value })} />
            <TextField size="small" label="生产日期" type="date" InputLabelProps={{ shrink: true }} value={form.productionDate} onChange={(e) => setForm({ ...form, productionDate: e.target.value })} />
            <TextField size="small" label="有效期" type="date" InputLabelProps={{ shrink: true }} value={form.expiryDate} onChange={(e) => setForm({ ...form, expiryDate: e.target.value })} />
            <FormControlLabel control={<Checkbox size="small" checked={form.isGift} onChange={(e) => setForm({ ...form, isGift: e.target.checked })} />} label="赠品" />
            <FormControlLabel control={<Checkbox size="small" checked={form.disabled} onChange={(e) => setForm({ ...form, disabled: e.target.checked })} />} label="禁用" />
            <FormControlLabel control={<Checkbox size="small" checked={form.privateFlag} onChange={(e) => setForm({ ...form, privateFlag: e.target.checked })} />} label="私密" />
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialogOpen(false)}>取消</Button>
          <Button variant="contained" onClick={handleSave}>保存(F5)</Button>
        </DialogActions>
      </Dialog>

      {/* 新增类别 */}
      <Dialog open={categoryDialog} onClose={() => setCategoryDialog(false)} maxWidth="xs" fullWidth>
        <DialogTitle>新增商品类别</DialogTitle>
        <DialogContent dividers className="space-y-3">
          <TextField size="small" fullWidth label="类别名称" value={catName} onChange={(e) => setCatName(e.target.value)} />
          <TextField size="small" fullWidth label="编号前缀（如 SP、XW）" value={catPrefix} onChange={(e) => setCatPrefix(e.target.value)}
            helperText="商品编号将按「前缀 + 6 位流水」自动生成" />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCategoryDialog(false)}>取消</Button>
          <Button variant="contained" onClick={handleAddCategory}>保存</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
