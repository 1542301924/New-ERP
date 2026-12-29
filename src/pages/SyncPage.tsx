import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Card, CardContent, Chip, CircularProgress, Divider,
  FormControlLabel, Stack, Switch, Table, TableBody, TableCell, TableHead,
  TableRow, TextField, Typography,
} from '@mui/material';
import CloudSyncOutlinedIcon from '@mui/icons-material/CloudSyncOutlined';
import LanOutlinedIcon from '@mui/icons-material/LanOutlined';
import CheckCircleOutlineRoundedIcon from '@mui/icons-material/CheckCircleOutlineRounded';
import ErrorOutlineRoundedIcon from '@mui/icons-material/ErrorOutlineRounded';
import type { AccountSet, Operator } from '../db/types';
import { HttpSyncTransport } from '../sync/httpTransport';
import { getDeviceName, pendingCount, setDeviceName } from '../sync/capture';
import { getSyncState, resetSyncProgress, runSync, saveSyncState, type SyncState } from '../sync/engine';
import type { MergeConflict, SyncResult } from '../sync/types';

/** 桌面端桥接（Electron preload 暴露） */
interface DesktopBridge {
  isDesktop: boolean;
  lanStatus: () => Promise<{
    running: boolean;
    port: number;
    addresses: string[];
    url: string;
  }>;
}

function getBridge(): DesktopBridge | null {
  const w = window as unknown as { erpDesktop?: DesktopBridge };
  return w.erpDesktop ?? null;
}

interface Props {
  operator: Operator;
  account: AccountSet;
  onNotify: (text: string) => void;
}

export default function SyncPage({ operator, account, onNotify }: Props) {
  const [state, setState] = useState<SyncState | null>(null);
  const [address, setAddress] = useState('');
  const [deviceName, setDeviceNameValue] = useState(getDeviceName());
  const [pending, setPending] = useState(0);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SyncResult | null>(null);
  const [conflicts, setConflicts] = useState<MergeConflict[]>([]);
  const [peer, setPeer] = useState<{ online: boolean; message: string; url: string } | null>(null);
  const [autoSync, setAutoSync] = useState(false);

  const refresh = useCallback(async () => {
    const s = await getSyncState(account.id);
    setState(s);
    setAddress(s.peerAddress);
    setAutoSync(s.autoSync);
    setPending(await pendingCount(account.id));
  }, [account.id]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /** 读取桌面端局域网服务状态 */
  useEffect(() => {
    const bridge = getBridge();
    if (!bridge) return;
    void bridge.lanStatus().then((info) => {
      setPeer({ online: info.running, message: `本机局域网服务运行中，端口 ${info.port}`, url: info.url });
    });
  }, []);

  /** 测试连接 */
  async function testConnection() {
    if (!address.trim()) {
      onNotify('请先填写局域网主机地址');
      return;
    }
    setBusy(true);
    const transport = new HttpSyncTransport(address.trim());
    const info = await transport.info();
    setPeer({ online: info.online, message: info.message, url: address.trim() });
    setBusy(false);
    onNotify(info.online ? `连接成功：${info.name || '局域网主机'}` : info.message);
  }

  /** 执行一次同步 */
  async function handleSync() {
    if (!address.trim()) {
      onNotify('请先填写局域网主机地址');
      return;
    }
    setBusy(true);
    setResult(null);
    setConflicts([]);
    try {
      const transport = new HttpSyncTransport(address.trim());
      const r = await runSync(account.id, transport);
      setResult(r);
      setConflicts(r.conflicts);
      onNotify(r.message);
      const s = await getSyncState(account.id);
      await saveSyncState({ ...s, peerAddress: address.trim() });
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  /** 重新全量对齐：重置同步进度后立即同步一次 */
  async function handleFullSync() {
    if (!address.trim()) {
      onNotify('请先填写局域网主机地址');
      return;
    }
    setBusy(true);
    setResult(null);
    setConflicts([]);
    try {
      await resetSyncProgress(account.id);
      const transport = new HttpSyncTransport(address.trim());
      const r = await runSync(account.id, transport);
      setResult(r);
      setConflicts(r.conflicts);
      onNotify(`已全量对齐：${r.message}`);
      const s = await getSyncState(account.id);
      await saveSyncState({ ...s, peerAddress: address.trim() });
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  /** 保存设置 */
  async function handleSave() {
    const s = await getSyncState(account.id);
    setDeviceName(deviceName);
    await saveSyncState({
      ...s,
      peerAddress: address.trim(),
      autoSync,
      enabled: address.trim().length > 0,
    });
    onNotify('同步设置已保存');
    await refresh();
  }

  return (
    <Box sx={{ maxWidth: 1000, mx: 'auto', p: 3 }}>
      <Stack direction="row" alignItems="center" spacing={1.5} sx={{ mb: 1 }}>
        <CloudSyncOutlinedIcon color="primary" />
        <Typography variant="h6">局域网同步中心</Typography>
        <Chip size="small" label="离线优先 · 断网照常开单" variant="outlined" />
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
        多台电脑在同一局域网内共享数据：一台作为主机，其余机器填入主机地址即可同步。
        商品、客户、单据按字段级版本号自动合并；库存按事务流水重放，保证各端结存一致。
      </Typography>

      <Card variant="outlined" sx={{ mb: 2 }}>
        <CardContent>
          <Typography variant="subtitle2" sx={{ mb: 2 }}>同步配置</Typography>
          <Stack spacing={2}>
            <TextField
              label="局域网主机地址"
              placeholder="http://192.168.1.20:8730"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              size="small"
              fullWidth
              helperText="主机地址由主机端「帮助 → 局域网访问地址」查看"
            />
            <TextField
              label="本机名称"
              value={deviceName}
              onChange={(e) => setDeviceNameValue(e.target.value)}
              size="small"
              fullWidth
              helperText="用于在主机端区分不同机器"
            />
            <FormControlLabel
              control={<Switch checked={autoSync} onChange={(e) => setAutoSync(e.target.checked)} />}
              label="打开系统时自动同步（每 5 分钟）"
            />
            <Stack direction="row" spacing={0.5}>
              <Typography variant="body2">当前操作员：{operator.displayName || operator.username}</Typography>
            </Stack>
            <Stack direction="row" spacing={1.5} sx={{ flexWrap: 'wrap', gap: 1 }}>
              <Button variant="outlined" onClick={handleSave} disabled={busy}>保存设置</Button>
              <Button variant="outlined" startIcon={<LanOutlinedIcon />} onClick={testConnection} disabled={busy}>
                测试连接
              </Button>
              <Button variant="outlined" onClick={handleFullSync} disabled={busy || !address.trim()}>
                重新全量对齐
              </Button>
              <Button variant="contained" onClick={handleSync} disabled={busy || !address.trim()}>
                {busy ? <CircularProgress size={18} /> : '立即同步'}
              </Button>
            </Stack>
          </Stack>
        </CardContent>
      </Card>

      {peer && (
        <Alert
          severity={peer.online ? 'success' : 'warning'}
          icon={peer.online ? <CheckCircleOutlineRoundedIcon /> : <ErrorOutlineRoundedIcon />}
          sx={{ mb: 2 }}
        >
          {peer.message}
          {peer.url && peer.online ? `　主机地址：${peer.url}` : ''}
        </Alert>
      )}

      {result && (
        <Card variant="outlined" sx={{ mb: 2 }}>
          <CardContent>
            <Typography variant="subtitle2" sx={{ mb: 1.5 }}>最近一次同步结果</Typography>
            <Stack direction="row" spacing={1} sx={{ mb: 1.5, flexWrap: 'wrap', gap: 1 }}>
              <Chip size="small" label={`拉取 ${result.pulled} 条`} />
              <Chip size="small" label={`写入 ${result.applied} 条`} />
              <Chip size="small" label={`推送 ${result.pushed} 条`} />
              <Chip size="small" label={`库存重放 ${result.replayedItems} 项`} />
              {result.renamedDocs > 0 && (
                <Chip size="small" color="warning" label={`自动改号 ${result.renamedDocs} 张单据`} />
              )}
              <Chip size="small" label={`耗时 ${result.durationMs} 毫秒`} />
            </Stack>
            <Typography variant="body2" color="text.secondary">{result.message}</Typography>
          </CardContent>
        </Card>
      )}

      <Card variant="outlined" sx={{ mb: 2 }}>
        <CardContent>
          <Stack direction="row" alignItems="center" justifyContent="space-between">
            <Typography variant="subtitle2">同步状态</Typography>
            <Chip size="small" color={pending > 0 ? 'warning' : 'default'} label={`待同步 ${pending} 条`} />
          </Stack>
          <Divider sx={{ my: 1.5 }} />
          <Stack spacing={0.5}>
            <Typography variant="body2">主机地址：{state?.peerAddress || '未设置'}</Typography>
            <Typography variant="body2">上次同步：{state?.lastSyncAt ? new Date(state.lastSyncAt).toLocaleString('zh-CN') : '尚未同步'}</Typography>
            <Typography variant="body2">同步结果：{state?.lastResult || '尚未同步'}</Typography>
            <Typography variant="body2">已推送版本：{state?.pushedVersion ?? 0}　已拉取版本：{state?.pulledVersion ?? 0}</Typography>
          </Stack>
        </CardContent>
      </Card>

      {conflicts.length > 0 && (
        <Card variant="outlined">
          <CardContent>
            <Typography variant="subtitle2" sx={{ mb: 1.5 }}>
              冲突记录（{conflicts.length} 处，已按版本号自动合并）
            </Typography>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>数据表</TableCell>
                  <TableCell>记录</TableCell>
                  <TableCell>字段</TableCell>
                  <TableCell>说明</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {conflicts.slice(0, 50).map((c, i) => (
                  <TableRow key={`${c.entityId}-${c.field}-${i}`}>
                    <TableCell>{c.table}</TableCell>
                    <TableCell sx={{ fontFamily: 'monospace', fontSize: 12 }}>{c.entityId.slice(0, 8)}</TableCell>
                    <TableCell>{c.field}</TableCell>
                    <TableCell>{c.reason}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {conflicts.length > 50 && (
              <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: 'block' }}>
                仅显示前 50 条，共 {conflicts.length} 条
              </Typography>
            )}
          </CardContent>
        </Card>
      )}
    </Box>
  );
}
