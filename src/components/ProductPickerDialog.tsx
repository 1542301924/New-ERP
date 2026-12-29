import { useEffect, useMemo, useState } from 'react';
import {
  Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle,
  TextField, Typography,
} from '@mui/material';
import SearchOutlinedIcon from '@mui/icons-material/SearchOutlined';
import { db } from '../db/database';
import { listByAccount } from '../db/repositories/masterData';
import type { Product } from '../db/types';

interface Props {
  open: boolean;
  accountId: string;
  title: string;
  /** 只显示套件商品 */
  kitsOnly?: boolean;
  onClose: () => void;
  onConfirm: (products: Product[]) => void;
}

/** 商品选择对话框：支持搜索、勾选与套件筛选 */
export default function ProductPickerDialog({ open, accountId, title, kitsOnly, onClose, onConfirm }: Props) {
  const [products, setProducts] = useState<Product[]>([]);
  const [keyword, setKeyword] = useState('');
  const [selected, setSelected] = useState<string[]>([]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      const rows = await listByAccount<Product>(db.products, accountId);
      if (cancelled) return;
      setProducts(rows.filter((p) => !p.disabled).sort((a, b) => a.code.localeCompare(b.code)));
      setSelected([]);
      setKeyword('');
    })();
    return () => { cancelled = true; };
  }, [open, accountId]);

  const visible = useMemo(() => {
    const k = keyword.trim().toLowerCase();
    return products.filter((p) => {
      if (kitsOnly && !p.isKit) return false;
      if (!k) return true;
      return [p.code, p.name, p.barcode, p.spec, p.productPartsNo].some((v) => v.toLowerCase().includes(k));
    });
  }, [products, keyword, kitsOnly]);

  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent dividers>
        <TextField
          size="small" fullWidth placeholder="搜索商品编号、名称、条码、规格" value={keyword}
          onChange={(e) => setKeyword(e.target.value)} sx={{ mb: 2 }}
          InputProps={{ endAdornment: <SearchOutlinedIcon fontSize="small" /> }}
          autoFocus
        />
        <Box className="flex flex-col" sx={{ maxHeight: 380, overflow: 'auto' }}>
          {visible.map((p) => (
            <Box
              key={p.id}
              className="flex items-center gap-2 px-2 py-1.5"
              sx={{ borderBottom: `1px solid ${'rgba(0,0,0,.06)'}`, cursor: 'pointer', '&:hover': { bgcolor: 'rgba(0,0,0,.03)' } }}
              onClick={() => setSelected((prev) => prev.includes(p.id) ? prev.filter((id) => id !== p.id) : [...prev, p.id])}
            >
              <Checkbox size="small" checked={selected.includes(p.id)} />
              <Typography sx={{ fontSize: 13, width: 110 }}>{p.code}</Typography>
              <Typography sx={{ fontSize: 13, flex: 1 }}>{p.name}</Typography>
              {p.isKit && <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>套件</Typography>}
              <Typography sx={{ fontSize: 12.5, color: 'text.secondary', width: 90 }}>{p.spec}</Typography>
              <Typography sx={{ fontSize: 12.5, color: 'text.secondary', width: 60 }}>{p.unit}</Typography>
            </Box>
          ))}
          {visible.length === 0 && (
            <Typography sx={{ py: 5, textAlign: 'center', color: 'text.secondary', fontSize: 13 }}>没有匹配的商品</Typography>
          )}
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>取消</Button>
        <Button variant="contained" onClick={() => {
          const picked = products.filter((p) => selected.includes(p.id));
          if (picked.length === 0) return;
          onConfirm(picked);
          onClose();
        }}>加入单据（已选 {selected.length}）</Button>
      </DialogActions>
    </Dialog>
  );
}
