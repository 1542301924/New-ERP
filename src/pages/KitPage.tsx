import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, IconButton, MenuItem, Table, TableBody, TableCell, TableContainer,
  TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import SaveOutlinedIcon from '@mui/icons-material/SaveOutlined';
import { db } from '../db/database';
import { formatMilliQty, qtyToMilli } from '../db/money';
import { listByAccount } from '../db/repositories/masterData';
import { clearKit, listKitDetails, saveKit } from '../db/repositories/kit';
import type { Operator, Product } from '../db/types';

interface Props {
  operator: Operator;
  onNotify: (text: string) => void;
}

interface ComponentRow {
  id: string;
  componentProductId: string;
  qty: string;
}

/** 材料套件 BOM 管理：套件由哪些子件组成、出库时按 BOM 展开扣减 */
export default function KitPage({ operator, onNotify }: Props) {
  const accountId = operator.accountId;
  const [products, setProducts] = useState<Product[]>([]);
  const [kitId, setKitId] = useState('');
  const [rows, setRows] = useState<ComponentRow[]>([]);
  const [kits, setKits] = useState<Array<{ kit: Product; components: Array<{ componentProductId: string; qtyMilli: number }> }>>([]);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);

  const refresh = useCallback(() => setRevision((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [prods, details] = await Promise.all([
        listByAccount<Product>(db.products, accountId),
        listKitDetails(accountId),
      ]);
      if (cancelled) return;
      setProducts(prods.filter((p) => !p.disabled));
      setKits(details.map((d) => ({
        kit: d.kit,
        components: d.components.map((c) => ({ componentProductId: c.componentProductId, qtyMilli: c.qtyMilli })),
      })));
    })();
    return () => { cancelled = true; };
  }, [accountId, revision]);

  useEffect(() => {
    const detail = kits.find((k) => k.kit.id === kitId);
    if (!detail) {
      setRows([]);
      return;
    }
    setRows(detail.components.map((c, i) => ({
      id: `${c.componentProductId}-${i}`,
      componentProductId: c.componentProductId,
      qty: formatMilliQty(c.qtyMilli),
    })));
  }, [kitId, kits]);

  async function handleSave() {
    setError('');
    try {
      if (!kitId) throw new Error('请先选择套件商品');
      const components = rows.map((r) => ({ componentProductId: r.componentProductId, qtyMilli: qtyToMilli(r.qty || '0') }));
      await saveKit(accountId, kitId, components, operator.id, operator.displayName);
      onNotify('套件 BOM 已保存，销售开单时可按材料套件出库');
      refresh();
    } catch (e) {
      const message = e instanceof Error ? e.message : '保存失败';
      setError(message);
      onNotify(message);
    }
  }

  async function handleClear() {
    if (!kitId) return;
    try {
      await clearKit(accountId, kitId, operator.id, operator.displayName);
      setKitId('');
      setRows([]);
      onNotify('已取消该商品的套件标识');
      refresh();
    } catch (e) {
      onNotify(e instanceof Error ? e.message : '操作失败');
    }
  }

  return (
    <Box>
      <Box className="mb-4">
        <Typography sx={{ fontSize: 22, fontWeight: 600 }}>材料套件（BOM）</Typography>
        <Typography sx={{ fontSize: 13, color: 'text.secondary', mt: 0.3 }}>
          套件商品不单独占库存，销售出库时按 BOM 展开扣减子件库存。
        </Typography>
      </Box>

      <Box className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Box className="chat-panel p-4">
          <Typography sx={{ fontSize: 14, fontWeight: 600, mb: 2 }}>已维护的套件</Typography>
          <Box className="flex flex-col gap-1">
            {kits.length === 0 && (
              <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>还没有套件，请在右侧选择商品后配置。</Typography>
            )}
            {kits.map((k) => (
              <button key={k.kit.id} className={`chat-nav-item ${kitId === k.kit.id ? 'active' : ''}`}
                onClick={() => setKitId(k.kit.id)}>
                <span className="truncate">{k.kit.code} {k.kit.name}</span>
                <Typography component="span" sx={{ fontSize: 11.5, color: 'text.secondary', ml: 'auto' }}>
                  {k.components.length} 子件
                </Typography>
              </button>
            ))}
          </Box>
        </Box>

        <Box className="chat-panel p-4 lg:col-span-2">
          <Box className="flex flex-wrap items-center gap-2 mb-3">
            <TextField size="small" select label="选择套件商品" value={kitId} onChange={(e) => setKitId(e.target.value)} sx={{ flex: '1 1 240px' }}>
              <MenuItem value="">请选择商品</MenuItem>
              {products.map((p) => <MenuItem key={p.id} value={p.id}>{p.code} {p.name}</MenuItem>)}
            </TextField>
            <Button size="small" variant="contained" startIcon={<SaveOutlinedIcon />} onClick={handleSave}>保存BOM</Button>
            <Button size="small" variant="text" onClick={handleClear}>取消套件标识</Button>
          </Box>

          {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

          <TableContainer>
            <Table size="small" sx={{ minWidth: 520 }}>
              <TableHead>
                <TableRow>
                  <TableCell>子件商品</TableCell><TableCell width={140}>单套用量</TableCell>
                  <TableCell width={50} align="center">操作</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>
                      <TextField size="small" select fullWidth value={row.componentProductId}
                        onChange={(e) => setRows((prev) => prev.map((r) => r.id === row.id ? { ...r, componentProductId: e.target.value } : r))}>
                        {products.filter((p) => p.id !== kitId).map((p) => (
                          <MenuItem key={p.id} value={p.id}>{p.code} {p.name}</MenuItem>
                        ))}
                      </TextField>
                    </TableCell>
                    <TableCell>
                      <TextField size="small" value={row.qty}
                        onChange={(e) => setRows((prev) => prev.map((r) => r.id === row.id ? { ...r, qty: e.target.value } : r))} />
                    </TableCell>
                    <TableCell align="center">
                      <Tooltip title="删除子件">
                        <IconButton size="small" onClick={() => setRows((prev) => prev.filter((r) => r.id !== row.id))}>
                          <DeleteOutlineIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    </TableCell>
                  </TableRow>
                ))}
                {rows.length === 0 && (
                  <TableRow><TableCell colSpan={3} align="center" sx={{ py: 5, color: 'text.secondary' }}>
                    选择套件商品后可添加子件
                  </TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>

          <Button size="small" variant="outlined" sx={{ mt: 2 }}
            onClick={() => setRows((prev) => [...prev, { id: `row-${Date.now()}`, componentProductId: '', qty: '1' }])}>
            添加子件行
          </Button>
        </Box>
      </Box>
    </Box>
  );
}
