import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem,
  Paper, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import { db } from '../db/database';
import { hashPassword, makeSalt } from '../db/auth';
import { formatMilliYuan, yuanToMilli } from '../db/money';
import { createDepartment, createOperator, createPartner, listByAccount } from '../db/repositories/masterData';
import type { Department, Operator, Partner, Warehouse } from '../db/types';

export type MasterMode = 'supplier' | 'customer' | 'departments' | 'warehouses';

interface Props {
  mode: MasterMode;
  operator: Operator;
  onNotify: (text: string) => void;
}

const TITLES: Record<MasterMode, string> = {
  supplier: '供货商设置',
  customer: '客户设置',
  departments: '部门管理',
  warehouses: '仓库设置',
};

export default function MasterDataPage({ mode, operator, onNotify }: Props) {
  const accountId = operator.accountId;
  const [partners, setPartners] = useState<Partner[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [revision, setRevision] = useState(0);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState<Record<string, string>>({});

  const refresh = useCallback(() => setRevision((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [p, d, w] = await Promise.all([
        listByAccount<Partner>(db.partners, accountId),
        listByAccount<Department>(db.departments, accountId),
        listByAccount<Warehouse>(db.warehouses, accountId),
      ]);
      if (cancelled) return;
      setPartners(p.filter((x) => x.kind === (mode === 'supplier' ? 'supplier' : 'customer')));
      setDepartments(d);
      setWarehouses(w);
    })();
    return () => { cancelled = true; };
  }, [accountId, mode, revision]);

  function openCreate() {
    setForm(mode === 'warehouses' ? { warehouseType: '普通仓库' } : mode === 'departments' ? {} : { paymentTermsDays: '0' });
    setError('');
    setDialogOpen(true);
  }

  async function handleSave() {
    try {
      if (mode === 'supplier' || mode === 'customer') {
        await createPartner(accountId, mode === 'supplier' ? 'supplier' : 'customer', form.name ?? '', operator.id, operator.displayName, {
          contact: form.contact ?? '', phone: form.phone ?? '', taxNo: form.taxNo ?? '',
          bankName: form.bankName ?? '', bankAccount: form.bankAccount ?? '',
          province: form.province ?? '', city: form.city ?? '', district: form.district ?? '',
          address: form.address ?? '', paymentTermsDays: Number(form.paymentTermsDays || 0),
          openingReceivableMilli: yuanToMilli(form.openingReceivable || '0'),
          openingPayableMilli: yuanToMilli(form.openingPayable || '0'),
          remark: form.remark ?? '',
        });
      } else if (mode === 'departments') {
        await createDepartment(accountId, form.name ?? '', operator.id, operator.displayName);
      } else {
        if (!form.name?.trim()) throw new Error('仓库名称不能为空');
        const ts = new Date().toISOString();
        const count = warehouses.length + 1;
        await db.warehouses.add({
          id: crypto.randomUUID(), accountId, code: form.code || `WH${String(count).padStart(2, '0')}`,
          name: form.name.trim(), warehouseType: form.warehouseType || '普通仓库',
          address: form.address ?? '', manager: form.manager ?? '', enabled: true, createdAt: ts, updatedAt: ts,
        });
        await db.auditLogs.add({
          id: crypto.randomUUID(), accountId, operatorId: operator.id, operatorName: operator.displayName,
          action: '新增仓库', targetType: '仓库', targetId: '', detail: form.name, ip: '本机', createdAt: ts, updatedAt: ts,
        });
      }
      setDialogOpen(false);
      refresh();
      onNotify(`已保存${TITLES[mode]}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败');
    }
  }

  const partnerHeaders = ['单位名称', '联系人', '联系电话', '税号', '开户行', '银行账号', '省市区/地址', '账期(天)', '期初应收', '期初应付'];
  const warehouseHeaders = ['仓库编码', '仓库名称', '仓库类型', '地址', '负责人', '状态'];

  return (
    <Paper elevation={0} className="chat-panel" sx={{ p: 2.5, minHeight: 'calc(100vh - 160px)', display: 'flex', flexDirection: 'column' }}>
      <Box className="flex items-center justify-between mb-3">
        <Box>
          <Typography sx={{ fontSize: 20, fontWeight: 600 }}>{TITLES[mode]}</Typography>
          <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mt: 0.3 }}>
            共 {(mode === 'supplier' || mode === 'customer' ? partners : mode === 'departments' ? departments : warehouses).length} 条记录
          </Typography>
        </Box>
        <Button variant="contained" size="small" startIcon={<AddIcon />} onClick={openCreate}>新增</Button>
      </Box>
      <TableContainer sx={{ flex: 1 }}>
        <Table size="small" stickyHeader>
          <TableHead>
            <TableRow>
              {(mode === 'supplier' || mode === 'customer' ? partnerHeaders
                : mode === 'departments' ? ['部门编码', '部门名称', '负责人', '状态']
                  : warehouseHeaders).map((h) => <TableCell key={h}>{h}</TableCell>)}
            </TableRow>
          </TableHead>
          <TableBody>
            {(mode === 'supplier' || mode === 'customer' ? partners : mode === 'departments' ? departments : warehouses).map((row) => (
              <TableRow key={row.id} hover>
                {mode === 'supplier' || mode === 'customer' ? (
                  (() => {
                    const p = row as Partner;
                    return [
                      p.name, p.contact, p.phone, p.taxNo, p.bankName, p.bankAccount,
                      [p.province, p.city, p.district, p.address].filter(Boolean).join(' '),
                      String(p.paymentTermsDays), formatMilliYuan(p.openingReceivableMilli), formatMilliYuan(p.openingPayableMilli),
                    ].map((v, i) => <TableCell key={i}>{v}</TableCell>);
                  })()
                ) : mode === 'departments' ? (
                  (() => {
                    const d = row as Department;
                    return [d.code, d.name, d.manager, d.enabled ? '启用' : '停用'].map((v, i) => <TableCell key={i}>{v}</TableCell>);
                  })()
                ) : (
                  (() => {
                    const w = row as Warehouse;
                    return [w.code, w.name, w.warehouseType, w.address, w.manager, w.enabled ? '启用' : '停用'].map((v, i) => <TableCell key={i}>{v}</TableCell>);
                  })()
                )}
              </TableRow>
            ))}
            {(mode === 'supplier' || mode === 'customer' ? partners : mode === 'departments' ? departments : warehouses).length === 0 && (
              <TableRow><TableCell colSpan={10} align="center" sx={{ py: 7, color: 'text.secondary' }}>
                暂无数据，点击右上角「新增」开始录入
              </TableCell></TableRow>
            )}
          </TableBody>
        </Table>
      </TableContainer>

      <Dialog open={dialogOpen} onClose={() => setDialogOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>新增{TITLES[mode]}</DialogTitle>
        <DialogContent dividers className="space-y-3">
          {error && <Alert severity="error">{error}</Alert>}
          <Box className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <TextField size="small" required label="名称" value={form.name ?? ''} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            {(mode === 'supplier' || mode === 'customer') && <>
              <TextField size="small" label="联系人" value={form.contact ?? ''} onChange={(e) => setForm({ ...form, contact: e.target.value })} />
              <TextField size="small" label="联系电话" value={form.phone ?? ''} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              <TextField size="small" label="税号" value={form.taxNo ?? ''} onChange={(e) => setForm({ ...form, taxNo: e.target.value })} />
              <TextField size="small" label="开户行" value={form.bankName ?? ''} onChange={(e) => setForm({ ...form, bankName: e.target.value })} />
              <TextField size="small" label="银行账号" value={form.bankAccount ?? ''} onChange={(e) => setForm({ ...form, bankAccount: e.target.value })} />
              <TextField size="small" label="省份" value={form.province ?? ''} onChange={(e) => setForm({ ...form, province: e.target.value })} />
              <TextField size="small" label="城市" value={form.city ?? ''} onChange={(e) => setForm({ ...form, city: e.target.value })} />
              <TextField size="small" label="区县" value={form.district ?? ''} onChange={(e) => setForm({ ...form, district: e.target.value })} />
              <TextField size="small" label="详细地址" value={form.address ?? ''} onChange={(e) => setForm({ ...form, address: e.target.value })} />
              <TextField size="small" label="账期(天)" value={form.paymentTermsDays ?? '0'} onChange={(e) => setForm({ ...form, paymentTermsDays: e.target.value })} />
              <TextField size="small" label="期初应收(元)" value={form.openingReceivable ?? '0'} onChange={(e) => setForm({ ...form, openingReceivable: e.target.value })} />
              <TextField size="small" label="期初应付(元)" value={form.openingPayable ?? '0'} onChange={(e) => setForm({ ...form, openingPayable: e.target.value })} />
            </>}
            {mode === 'warehouses' && <>
              <TextField size="small" label="仓库编码" value={form.code ?? ''} onChange={(e) => setForm({ ...form, code: e.target.value })} />
              <TextField size="small" select label="仓库类型" value={form.warehouseType ?? '普通仓库'} onChange={(e) => setForm({ ...form, warehouseType: e.target.value })}>
                {['主仓库', '成品仓库', '原材料仓', '油品仓', '备品仓', '普通仓库'].map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
              </TextField>
              <TextField size="small" label="地址" value={form.address ?? ''} onChange={(e) => setForm({ ...form, address: e.target.value })} />
              <TextField size="small" label="负责人" value={form.manager ?? ''} onChange={(e) => setForm({ ...form, manager: e.target.value })} />
            </>}
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialogOpen(false)}>取消</Button>
          <Button variant="contained" onClick={handleSave}>保存</Button>
        </DialogActions>
      </Dialog>
    </Paper>
  );
}

/** 复用：创建操作员弹窗组件在 SystemSettingsPage 中调用 */
export async function addOperatorWithPassword(
  accountId: string, username: string, displayName: string, password: string, roleId: string,
  warehouseIds: string[], currentOperator: Operator,
): Promise<Operator> {
  const salt = makeSalt();
  return createOperator({
    accountId, username, displayName, salt, passwordHash: await hashPassword(password, salt),
    roleId, warehouseIds, enabled: true,
  }, currentOperator.id, currentOperator.displayName);
}
