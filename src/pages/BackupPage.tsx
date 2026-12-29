import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Card, CardContent, Chip, Dialog, DialogActions,
  DialogContent, DialogTitle, FormControlLabel, IconButton, Stack, Switch,
  Table, TableBody, TableCell, TableHead, TableRow, Typography,
} from '@mui/material';
import BackupOutlinedIcon from '@mui/icons-material/BackupOutlined';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import UploadRoundedIcon from '@mui/icons-material/UploadRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import type { AccountSet, Operator } from '../db/types';
import {
  AutoBackupScheduler,
  deleteBackup,
  downloadBackup,
  listBackups,
  restoreFromContent,
  saveBackup,
  type BackupRecord,
} from '../backup/backupService';

/** 桌面端桥接 */
interface DesktopBridge {
  isDesktop: boolean;
  selectDirectory: () => Promise<{ ok: boolean; path?: string; canceled?: boolean }>;
  selectFile: () => Promise<{ ok: boolean; content?: string; path?: string; canceled?: boolean; message?: string }>;
  writeBackupFile: (dir: string, name: string, content: string) => Promise<{ ok: boolean; message: string; path?: string }>;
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

export default function BackupPage({ operator, account, onNotify }: Props) {
  const [records, setRecords] = useState<BackupRecord[]>([]);
  const [busy, setBusy] = useState(false);
  const [autoBackup, setAutoBackup] = useState(false);
  const [includeAccounts, setIncludeAccounts] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<BackupRecord | null>(null);
  const [pendingContent, setPendingContent] = useState<{ content: string; name: string } | null>(null);
  const [scheduler] = useState(() => new AutoBackupScheduler({
    accountId: account.id,
    operatorName: operator.displayName,
    includeAccounts: false,
    onDone: (message) => onNotify(message),
  }));

  const refresh = useCallback(async () => {
    setRecords(await listBackups(account.id));
  }, [account.id]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (autoBackup) {
      scheduler.start();
    } else {
      scheduler.stop();
    }
    return () => scheduler.stop();
  }, [autoBackup, scheduler]);

  /** 立即备份 */
  async function handleBackup() {
    setBusy(true);
    try {
      const record = await saveBackup(account.id, {
        operatorName: operator.displayName,
        includeAccounts,
        kind: 'manual',
      });
      onNotify(`备份已完成：${record.fileName}`);
      await refresh();
    } catch (e) {
      onNotify(e instanceof Error ? e.message : '备份失败');
    } finally {
      setBusy(false);
    }
  }

  /** 导出备份文件到本地 */
  async function handleExport(record: BackupRecord) {
    downloadBackup(record.content, record.fileName);
    onNotify(`已导出备份文件：${record.fileName}`);
  }

  /** 异地备份：保存到指定目录 */
  async function handleRemote(record: BackupRecord) {
    const bridge = getBridge();
    if (!bridge) {
      downloadBackup(record.content, record.fileName);
      onNotify('浏览器模式已下载文件，可手动存入网盘或移动硬盘作为异地备份');
      return;
    }
    const dir = await bridge.selectDirectory();
    if (!dir.ok || dir.canceled) return;
    const result = await bridge.writeBackupFile(dir.path!, record.fileName, record.content);
    onNotify(result.ok ? `异地备份已保存：${result.path}` : result.message);
  }

  /** 导入备份文件 */
  async function handleImport() {
    const bridge = getBridge();
    let content = '';
    let name = '外部备份文件';
    if (bridge) {
      const file = await bridge.selectFile();
      if (!file.ok || file.canceled) {
        if (!file.ok && file.message) onNotify(file.message);
        return;
      }
      content = file.content ?? '';
      name = file.path ?? name;
    } else {
      // 浏览器模式：用文件选择框
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'application/json,.json';
      const file = await new Promise<File | null>((resolve) => {
        input.onchange = () => resolve(input.files?.[0] ?? null);
        input.click();
      });
      if (!file) return;
      content = await file.text();
      name = file.name;
    }
    setPendingContent({ content, name });
  }

  /** 执行还原 */
  async function handleRestore() {
    if (!pendingContent) return;
    setBusy(true);
    try {
      const result = await restoreFromContent(pendingContent.content, { includeAccounts });
      onNotify(result.message);
      setPendingContent(null);
      await refresh();
    } catch (e) {
      onNotify(e instanceof Error ? e.message : '还原失败');
    } finally {
      setBusy(false);
    }
  }

  /** 删除备份 */
  async function handleDelete(id: string) {
    await deleteBackup(id);
    onNotify('备份记录已删除');
    await refresh();
  }

  return (
    <Box sx={{ maxWidth: 1000, mx: 'auto', p: 3 }}>
      <Stack direction="row" alignItems="center" spacing={1.5} sx={{ mb: 1 }}>
        <BackupOutlinedIcon color="primary" />
        <Typography variant="h6">数据备份与还原</Typography>
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
        建议每天备份一次。还原时只恢复业务数据，账号与操作日志保持不变，防止覆盖现有操作员与痕迹。
      </Typography>

      <Card variant="outlined" sx={{ mb: 2 }}>
        <CardContent>
          <Typography variant="subtitle2" sx={{ mb: 2 }}>备份设置</Typography>
          <Stack spacing={1.5}>
            <FormControlLabel
              control={<Switch checked={autoBackup} onChange={(e) => setAutoBackup(e.target.checked)} />}
              label="开启每日自动备份（每天凌晨 2 点执行）"
            />
            <FormControlLabel
              control={<Switch checked={includeAccounts} onChange={(e) => setIncludeAccounts(e.target.checked)} />}
              label="备份中包含账号与角色（还原时默认仍不覆盖账号）"
            />
            <Stack direction="row" spacing={1.5} sx={{ flexWrap: 'wrap', gap: 1 }}>
              <Button
                variant="contained"
                startIcon={<BackupOutlinedIcon />}
                onClick={handleBackup}
                disabled={busy}
              >
                立即备份
              </Button>
              <Button variant="outlined" startIcon={<UploadRoundedIcon />} onClick={handleImport} disabled={busy}>
                导入备份文件
              </Button>
            </Stack>
          </Stack>
        </CardContent>
      </Card>

      <Card variant="outlined">
        <CardContent>
          <Typography variant="subtitle2" sx={{ mb: 1.5 }}>
            本地备份记录（{records.length}）
          </Typography>
          {records.length === 0 ? (
            <Typography variant="body2" color="text.secondary">暂无备份记录</Typography>
          ) : (
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>文件名</TableCell>
                  <TableCell>类型</TableCell>
                  <TableCell>时间</TableCell>
                  <TableCell>记录数</TableCell>
                  <TableCell>大小</TableCell>
                  <TableCell align="right">操作</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {records.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell sx={{ fontSize: 13 }}>{r.fileName}</TableCell>
                    <TableCell>
                      <Chip
                        size="small"
                        label={r.kind === 'auto' ? '自动' : r.kind === 'import' ? '导入' : '手动'}
                        variant="outlined"
                      />
                    </TableCell>
                    <TableCell sx={{ fontSize: 13 }}>{new Date(r.createdAt).toLocaleString('zh-CN')}</TableCell>
                    <TableCell>{r.recordCount}</TableCell>
                    <TableCell>{(r.size / 1024).toFixed(1)} KB</TableCell>
                    <TableCell align="right">
                      <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                        <Button size="small" onClick={() => setRestoreTarget(r)}>还原</Button>
                        <IconButton size="small" onClick={() => handleExport(r)} title="导出备份文件">
                          <DownloadRoundedIcon fontSize="small" />
                        </IconButton>
                        <IconButton size="small" onClick={() => handleRemote(r)} title="保存到指定目录（异地备份）">
                          <FolderOutlinedIcon fontSize="small" />
                        </IconButton>
                        <IconButton size="small" onClick={() => handleDelete(r.id)} title="删除备份记录">
                          <DeleteOutlineRoundedIcon fontSize="small" />
                        </IconButton>
                      </Stack>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* 还原确认 */}
      <Dialog open={!!restoreTarget} onClose={() => setRestoreTarget(null)} maxWidth="sm" fullWidth>
        <DialogTitle>确认还原备份</DialogTitle>
        <DialogContent>
          <Alert severity="warning" sx={{ mb: 2 }}>
            还原会用备份中的业务数据覆盖当前账套的对应数据，操作不可撤销。
          </Alert>
          <Typography variant="body2">
            备份文件：{restoreTarget?.fileName}
            <br />
            备份时间：{restoreTarget ? new Date(restoreTarget.createdAt).toLocaleString('zh-CN') : ''}
            <br />
            记录条数：{restoreTarget?.recordCount}
          </Typography>
          <Typography variant="body2" sx={{ mt: 1 }}>
            账号与操作日志将保持不变（{includeAccounts ? '本次勾选了包含账号，账号数据仍会被还原' : '按安全约定不还原账号'}）。
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRestoreTarget(null)}>取消</Button>
          <Button
            variant="contained"
            color="error"
            onClick={async () => {
              if (!restoreTarget) return;
              setBusy(true);
              try {
                const result = await restoreFromContent(restoreTarget.content, { includeAccounts });
                onNotify(result.message);
                setRestoreTarget(null);
                await refresh();
              } catch (e) {
                onNotify(e instanceof Error ? e.message : '还原失败');
              } finally {
                setBusy(false);
              }
            }}
            disabled={busy}
          >
            确认还原
          </Button>
        </DialogActions>
      </Dialog>

      {/* 外部导入文件还原确认 */}
      <Dialog open={!!pendingContent} onClose={() => setPendingContent(null)} maxWidth="sm" fullWidth>
        <DialogTitle>确认还原导入的备份</DialogTitle>
        <DialogContent>
          <Alert severity="warning" sx={{ mb: 2 }}>
            还原会用备份中的业务数据覆盖当前账套的对应数据，操作不可撤销。
          </Alert>
          <Typography variant="body2">备份文件：{pendingContent?.name}</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPendingContent(null)}>取消</Button>
          <Button variant="contained" color="error" onClick={handleRestore} disabled={busy}>
            确认还原
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
