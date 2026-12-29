import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, MenuItem, Table, TableBody, TableCell, TableContainer, TableHead,
  TableRow, Tab, Tabs, TextField, Typography,
} from '@mui/material';
import { db } from '../db/database';
import { formatMilliYuan, yuanToMilli } from '../db/money';
import { listByAccount } from '../db/repositories/masterData';
import { createPayment, createReceipt, getPartnerBalances, listLedgerEntries, LEDGER_TYPE_LABEL } from '../db/repositories/ledger';
import type { LedgerEntry, Operator, Partner } from '../db/types';

interface Props {
  operator: Operator;
  onNotify: (text: string) => void;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/** 往来帐款：应收/应付余额、收款付款登记与流水明细 */
export default function LedgerPage({ operator, onNotify }: Props) {
  const accountId = operator.accountId;
  const [tab, setTab] = useState(0);
  const [partners, setPartners] = useState<Partner[]>([]);
  const [balances, setBalances] = useState<Awaited<ReturnType<typeof getPartnerBalances>>>([]);
  const [entries, setEntries] = useState<LedgerEntry[]>([]);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ partnerId: '', amount: '', date: today(), remark: '' });

  const refresh = useCallback(() => setRevision((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [pts, bals, list] = await Promise.all([
        listByAccount<Partner>(db.partners, accountId),
        getPartnerBalances(accountId),
        listLedgerEntries(accountId),
      ]);
      if (cancelled) return;
      setPartners(pts);
      setBalances(bals);
      setEntries(list);
    })();
    return () => { cancelled = true; };
  }, [accountId, revision]);

  const customers = partners.filter((p) => p.kind === 'customer');
  const suppliers = partners.filter((p) => p.kind === 'supplier');
  const receivableRows = balances.filter((b) => b.receivableMilli !== 0);
  const payableRows = balances.filter((b) => b.payableMilli !== 0);

  async function submit(kind: 'receipt' | 'payment') {
    setError('');
    try {
      if (!form.partnerId) throw new Error('请选择往来单位');
      const amount = yuanToMilli(form.amount || '0');
      if (kind === 'receipt') {
        await createReceipt(accountId, form.partnerId, amount, form.date, form.remark, operator);
        onNotify('收款已登记，应收余额已冲减');
      } else {
        await createPayment(accountId, form.partnerId, amount, form.date, form.remark, operator);
        onNotify('付款已登记，应付余额已冲减');
      }
      setForm({ partnerId: '', amount: '', date: today(), remark: '' });
      refresh();
    } catch (e) {
      const message = e instanceof Error ? e.message : '登记失败';
      setError(message);
      onNotify(message);
    }
  }

  return (
    <Box>
      <Box className="mb-4">
        <Typography sx={{ fontSize: 22, fontWeight: 600 }}>往来帐款</Typography>
        <Typography sx={{ fontSize: 13, color: 'text.secondary', mt: 0.3 }}>
          销售单审核生效自动记应收，采购入库自动记应付；收款付款登记实时冲减余额。
        </Typography>
      </Box>

      <Tabs value={tab} onChange={(_, v: number) => setTab(v)} sx={{ mb: 2.5 }}>
        <Tab label="应收帐表" />
        <Tab label="应付帐表" />
        <Tab label="收款登记" />
        <Tab label="付款登记" />
        <Tab label="往来流水" />
      </Tabs>

      {tab === 0 && (
        <Box className="chat-panel p-4">
          <TableContainer>
            <Table size="small" sx={{ minWidth: 520 }}>
              <TableHead>
                <TableRow>
                  <TableCell>客户名称</TableCell><TableCell align="right">应收余额（元）</TableCell>
                  <TableCell>状态</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {receivableRows.map((b) => (
                  <TableRow key={b.partnerId} hover>
                    <TableCell sx={{ fontWeight: 500 }}>{b.partnerName}</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 600, color: b.receivableMilli > 0 ? 'error.main' : 'success.main' }}>
                      {formatMilliYuan(b.receivableMilli)}
                    </TableCell>
                    <TableCell>{b.receivableMilli > 0 ? '尚有欠款' : '已结清'}</TableCell>
                  </TableRow>
                ))}
                {receivableRows.length === 0 && (
                  <TableRow><TableCell colSpan={3} align="center" sx={{ py: 6, color: 'text.secondary' }}>暂无应收记录</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
        </Box>
      )}

      {tab === 1 && (
        <Box className="chat-panel p-4">
          <TableContainer>
            <Table size="small" sx={{ minWidth: 520 }}>
              <TableHead>
                <TableRow>
                  <TableCell>供货商名称</TableCell><TableCell align="right">应付余额（元）</TableCell>
                  <TableCell>状态</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {payableRows.map((b) => (
                  <TableRow key={b.partnerId} hover>
                    <TableCell sx={{ fontWeight: 500 }}>{b.partnerName}</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 600, color: b.payableMilli > 0 ? 'error.main' : 'success.main' }}>
                      {formatMilliYuan(b.payableMilli)}
                    </TableCell>
                    <TableCell>{b.payableMilli > 0 ? '尚欠货款' : '已结清'}</TableCell>
                  </TableRow>
                ))}
                {payableRows.length === 0 && (
                  <TableRow><TableCell colSpan={3} align="center" sx={{ py: 6, color: 'text.secondary' }}>暂无应付记录</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
        </Box>
      )}

      {(tab === 2 || tab === 3) && (
        <Box className="chat-panel p-4">
          <Typography sx={{ fontSize: 15, fontWeight: 600, mb: 2 }}>
            {tab === 2 ? '收款登记' : '付款登记'}
          </Typography>
          {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
          <Box className="grid grid-cols-1 lg:grid-cols-4 gap-3 mb-3">
            <TextField size="small" select label={tab === 2 ? '客户' : '供货商'} value={form.partnerId}
              onChange={(e) => setForm({ ...form, partnerId: e.target.value })}>
              <MenuItem value="">请选择</MenuItem>
              {(tab === 2 ? customers : suppliers).map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
            </TextField>
            <TextField size="small" label="金额（元）" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
            <TextField size="small" type="date" label="日期" InputLabelProps={{ shrink: true }}
              value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
            <TextField size="small" label="备注" value={form.remark} onChange={(e) => setForm({ ...form, remark: e.target.value })} />
          </Box>
          <Button variant="contained" onClick={() => submit(tab === 2 ? 'receipt' : 'payment')}>
            {tab === 2 ? '确认收款' : '确认付款'}
          </Button>
        </Box>
      )}

      {tab === 4 && (
        <Box className="chat-panel p-4">
          <TableContainer>
            <Table size="small" sx={{ minWidth: 720 }}>
              <TableHead>
                <TableRow>
                  <TableCell>日期</TableCell><TableCell>往来单位</TableCell><TableCell>类型</TableCell>
                  <TableCell>单据</TableCell><TableCell align="right">金额（元）</TableCell><TableCell>备注</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {entries.map((e) => (
                  <TableRow key={e.id} hover>
                    <TableCell>{e.date}</TableCell>
                    <TableCell>{partners.find((p) => p.id === e.partnerId)?.name ?? '—'}</TableCell>
                    <TableCell>{LEDGER_TYPE_LABEL[e.type]}</TableCell>
                    <TableCell>{e.docNo || '—'}</TableCell>
                    <TableCell align="right" sx={{ color: e.amountMilli >= 0 ? 'text.primary' : 'success.main', fontWeight: 500 }}>
                      {formatMilliYuan(e.amountMilli)}
                    </TableCell>
                    <TableCell>{e.remark}</TableCell>
                  </TableRow>
                ))}
                {entries.length === 0 && (
                  <TableRow><TableCell colSpan={6} align="center" sx={{ py: 6, color: 'text.secondary' }}>暂无往来流水</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
        </Box>
      )}
    </Box>
  );
}
