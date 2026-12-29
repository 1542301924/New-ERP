import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, MenuItem, Paper, Tab, Table, TableBody, TableCell, TableContainer,
  TableHead, TableRow, Tabs, TextField, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import { db, newId, nowIso } from '../db/database';
import { ALL_PERMISSIONS, PERMISSION_GROUPS, hashPassword, makeSalt } from '../db/auth';
import { createRole, listByAccount, updateAccountSet } from '../db/repositories/masterData';
import type { AccountSet, AuditLog, Operator, Role, Warehouse } from '../db/types';
import { addOperatorWithPassword } from './MasterDataPage';

interface Props {
  operator: Operator;
  account: AccountSet;
  onAccountUpdated: () => void;
  onNotify: (text: string) => void;
  onOpenTemplates: () => void;
}

export default function SystemSettingsPage({ operator, account, onAccountUpdated, onNotify, onOpenTemplates }: Props) {
  const accountId = operator.accountId;
  const [tab, setTab] = useState(0);
  const [roles, setRoles] = useState<Role[]>([]);
  const [operators, setOperators] = useState<Operator[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');

  const [roleDialog, setRoleDialog] = useState(false);
  const [roleName, setRoleName] = useState('');
  const [roleDesc, setRoleDesc] = useState('');
  const [rolePerms, setRolePerms] = useState<string[]>(ALL_PERMISSIONS);

  const [opDialog, setOpDialog] = useState(false);
  const [opForm, setOpForm] = useState({ username: '', displayName: '', password: '', roleId: '' });
  const [selectedWarehouses, setSelectedWarehouses] = useState<string[]>([]);
  const [pwdDialog, setPwdDialog] = useState(false);
  const [pwdForm, setPwdForm] = useState({ oldPassword: '', newPassword: '' });

  const [accountForm, setAccountForm] = useState({ name: account.name, companyName: account.companyName, companyAddress: account.companyAddress, companyPhone: account.companyPhone });

  const refresh = useCallback(() => setRevision((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [r, o, w, l] = await Promise.all([
        listByAccount<Role>(db.roles, accountId),
        listByAccount<Operator>(db.operators, accountId),
        listByAccount<Warehouse>(db.warehouses, accountId),
        db.auditLogs.where('accountId').equals(accountId).toArray(),
      ]);
      if (cancelled) return;
      setRoles(r);
      setOperators(o);
      setWarehouses(w);
      setLogs(l.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 200));
    })();
    return () => { cancelled = true; };
  }, [accountId, revision]);

  useEffect(() => {
    setAccountForm({ name: account.name, companyName: account.companyName, companyAddress: account.companyAddress, companyPhone: account.companyPhone });
  }, [account]);

  async function saveRole() {
    try {
      await createRole({
        id: newId(), accountId, name: roleName, description: roleDesc, permissions: rolePerms, enabled: true,
        createdAt: nowIso(), updatedAt: nowIso(),
      }, operator.id, operator.displayName);
      setRoleDialog(false);
      refresh();
      onNotify(`已保存角色「${roleName}」`);
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存角色失败');
    }
  }

  async function toggleRolePermission(role: Role, code: string) {
    const perms = role.permissions.includes(code)
      ? role.permissions.filter((p) => p !== code)
      : [...role.permissions, code];
    await db.roles.update(role.id, { permissions: perms, updatedAt: nowIso() });
    await db.auditLogs.add({
      id: newId(), accountId, operatorId: operator.id, operatorName: operator.displayName,
      action: '调整角色权限', targetType: '角色', targetId: role.id, detail: `${role.name}：${code}`,
      ip: '本机', createdAt: nowIso(), updatedAt: nowIso(),
    });
    refresh();
  }

  async function saveOperator() {
    try {
      if (!opForm.password) throw new Error('请设置初始密码');
      await addOperatorWithPassword(accountId, opForm.username, opForm.displayName, opForm.password, opForm.roleId, selectedWarehouses, operator);
      setOpDialog(false);
      refresh();
      onNotify(`已新增操作员「${opForm.username}」`);
    } catch (e) {
      setError(e instanceof Error ? e.message : '新增操作员失败');
    }
  }

  async function changeOwnPassword() {
    try {
      const oldHash = await hashPassword(pwdForm.oldPassword, operator.salt);
      if (oldHash !== operator.passwordHash) throw new Error('原密码不正确');
      if (!pwdForm.newPassword.trim()) throw new Error('新密码不能为空');
      const salt = makeSalt();
      await db.operators.update(operator.id, { salt, passwordHash: await hashPassword(pwdForm.newPassword, salt), updatedAt: nowIso() });
      await db.auditLogs.add({
        id: newId(), accountId, operatorId: operator.id, operatorName: operator.displayName,
        action: '修改密码', targetType: '操作员', targetId: operator.id, detail: '本人修改登录密码',
        ip: '本机', createdAt: nowIso(), updatedAt: nowIso(),
      });
      setPwdDialog(false);
      onNotify('密码已修改，下次登录请使用新密码');
    } catch (e) {
      setError(e instanceof Error ? e.message : '修改密码失败');
    }
  }

  async function saveAccount() {
    await updateAccountSet({ ...account, ...accountForm });
    onAccountUpdated();
    onNotify('已保存账套设置');
  }

  return (
    <Paper elevation={0} className="chat-panel" sx={{ p: 2.5, minHeight: 'calc(100vh - 160px)', display: 'flex', flexDirection: 'column' }}>
      <Box className="flex items-center justify-between">
        <Typography sx={{ fontSize: 20, fontWeight: 600 }}>系统设置</Typography>
        <Button size="small" variant="outlined" onClick={() => { setError(''); setPwdDialog(true); }}>修改密码</Button>
      </Box>
      <Tabs value={tab} onChange={(_, v: number) => setTab(v)} sx={{ mb: 2.5, borderBottom: 1, borderColor: 'divider' }}>
        <Tab label="角色管理" /><Tab label="操作员设置" /><Tab label="部门与仓库" /><Tab label="帐套管理" /><Tab label="报表设计" /><Tab label="查看日志" />
      </Tabs>

      <Box className="flex-1 overflow-auto">
        {tab === 0 && <>
          <Box className="flex justify-between items-center mb-2">
            <Typography variant="body2" color="text.secondary">勾选各岗位可用的菜单与操作权限；按 Q2.3-B 不做数据变更审批，所有操作均写入日志。</Typography>
            <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={() => { setError(''); setRoleName(''); setRoleDesc(''); setRolePerms(ALL_PERMISSIONS); setRoleDialog(true); }}>新增角色</Button>
          </Box>
          <TableContainer>
            <Table size="small">
              <TableHead><TableRow><TableCell>角色名称</TableCell><TableCell>说明</TableCell><TableCell>已授权项数</TableCell><TableCell>权限明细（点击勾选）</TableCell></TableRow></TableHead>
              <TableBody>
                {roles.map((role) => (
                  <TableRow key={role.id} hover>
                    <TableCell sx={{ fontWeight: 600 }}>{role.name}</TableCell>
                    <TableCell>{role.description}</TableCell>
                    <TableCell>{role.permissions.length}</TableCell>
                    <TableCell>
                      <Box className="flex flex-wrap gap-1">
                        {PERMISSION_GROUPS.map((g) => (
                          <Box key={g.group} className="mr-3">
                            <Typography variant="caption" color="text.secondary">{g.group}</Typography>
                            <Box className="flex flex-wrap gap-0.5">
                              {g.items.map((item) => (
                                <FormControlLabel key={item.code} sx={{ mr: 1, ml: 0 }}
                                  control={<Checkbox size="small" checked={role.permissions.includes('*') || role.permissions.includes(item.code)}
                                    onChange={() => toggleRolePermission(role, item.code)} />}
                                  label={<span style={{ fontSize: 12 }}>{item.label}</span>} />
                              ))}
                            </Box>
                          </Box>
                        ))}
                      </Box>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </>}

        {tab === 1 && <>
          <Box className="flex justify-between items-center mb-2">
            <Typography variant="body2" color="text.secondary">数据范围留空表示可访问全部仓库；选择具体仓库后仅能查看和操作所选仓库。</Typography>
            <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={() => {
              setError(''); setOpForm({ username: '', displayName: '', password: '', roleId: roles[1]?.id ?? roles[0]?.id ?? '' });
              setSelectedWarehouses([]); setOpDialog(true);
            }}>新增操作员</Button>
          </Box>
          <TableContainer>
            <Table size="small">
              <TableHead><TableRow><TableCell>登录名</TableCell><TableCell>姓名</TableCell><TableCell>角色</TableCell><TableCell>数据范围</TableCell><TableCell>状态</TableCell><TableCell>最近登录</TableCell></TableRow></TableHead>
              <TableBody>
                {operators.map((op) => (
                  <TableRow key={op.id} hover>
                    <TableCell>{op.username}</TableCell><TableCell>{op.displayName}</TableCell>
                    <TableCell>{roles.find((r) => r.id === op.roleId)?.name ?? ''}</TableCell>
                    <TableCell>{op.warehouseIds.length === 0 ? '全部仓库' : op.warehouseIds.map((id) => warehouses.find((w) => w.id === id)?.name).filter(Boolean).join('、')}</TableCell>
                    <TableCell>{op.enabled ? '启用' : '停用'}</TableCell>
                    <TableCell>{op.lastLoginAt ? new Date(op.lastLoginAt).toLocaleString('zh-CN') : '未登录'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </>}

        {tab === 2 && <Typography variant="body2" color="text.secondary">请使用左侧「常用功能 → 供货商设置 / 客户设置 / 部门管理 / 期初入库建账」或主界面对应入口进入维护。</Typography>}

        {tab === 3 && <Box className="max-w-xl space-y-3">
          <TextField size="small" fullWidth label="账套名称" value={accountForm.name} onChange={(e) => setAccountForm({ ...accountForm, name: e.target.value })} />
          <TextField size="small" fullWidth label="公司抬头（打印单据使用）" value={accountForm.companyName} onChange={(e) => setAccountForm({ ...accountForm, companyName: e.target.value })} />
          <TextField size="small" fullWidth label="公司地址" value={accountForm.companyAddress} onChange={(e) => setAccountForm({ ...accountForm, companyAddress: e.target.value })} />
          <TextField size="small" fullWidth label="公司电话" value={accountForm.companyPhone} onChange={(e) => setAccountForm({ ...accountForm, companyPhone: e.target.value })} />
          <Button variant="contained" onClick={saveAccount}>保存账套设置</Button>
        </Box>}

        {tab === 4 && <Box className="max-w-2xl">
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            报表设计即中文打印模板中心：可视化拖拽排版 + 中文源码视图，纸张、边距、字号、明细列、联次配色、条款文字全部可改；
            支持多联打印、强制预览，并可导出 PDF / HTML / 图片。模板可另存为企业专属版本，也可导入导出与恢复默认。
          </Typography>
          <Button variant="contained" startIcon={<AddIcon />} onClick={onOpenTemplates}>前往打印模板中心</Button>
        </Box>}

        {tab === 5 && <TableContainer>
          <Table size="small">
            <TableHead><TableRow><TableCell>时间</TableCell><TableCell>操作员</TableCell><TableCell>动作</TableCell><TableCell>对象</TableCell><TableCell>详情</TableCell><TableCell>来源</TableCell></TableRow></TableHead>
            <TableBody>
              {logs.map((log) => (
                <TableRow key={log.id} hover>
                  <TableCell>{new Date(log.createdAt).toLocaleString('zh-CN')}</TableCell>
                  <TableCell>{log.operatorName}</TableCell><TableCell>{log.action}</TableCell>
                  <TableCell>{log.targetType}</TableCell><TableCell>{log.detail}</TableCell><TableCell>{log.ip}</TableCell>
                </TableRow>
              ))}
              {logs.length === 0 && <TableRow><TableCell colSpan={6} align="center" sx={{ py: 5 }}>暂无操作日志</TableCell></TableRow>}
            </TableBody>
          </Table>
        </TableContainer>}
      </Box>

      {error && <Alert severity="error" sx={{ mt: 1 }}>{error}</Alert>}

      <Dialog open={roleDialog} onClose={() => setRoleDialog(false)} maxWidth="sm" fullWidth>
        <DialogTitle>新增角色</DialogTitle>
        <DialogContent dividers className="space-y-3">
          <TextField size="small" fullWidth required label="角色名称" value={roleName} onChange={(e) => setRoleName(e.target.value)} />
          <TextField size="small" fullWidth label="说明" value={roleDesc} onChange={(e) => setRoleDesc(e.target.value)} />
          <Box>
            <FormControlLabel control={<Checkbox size="small" checked={rolePerms.length === ALL_PERMISSIONS.length}
              onChange={(e) => setRolePerms(e.target.checked ? [...ALL_PERMISSIONS] : ['action.view'])} />} label="全部权限" />
            <Box className="flex flex-wrap gap-1">
              {PERMISSION_GROUPS.map((g) => g.items.map((item) => (
                <FormControlLabel key={item.code} sx={{ mr: 1, ml: 0 }}
                  control={<Checkbox size="small" checked={rolePerms.includes(item.code)}
                    onChange={(e) => setRolePerms(e.target.checked ? [...rolePerms, item.code] : rolePerms.filter((p) => p !== item.code))} />}
                  label={<span style={{ fontSize: 12 }}>{item.label}</span>} />
              )))}
            </Box>
          </Box>
        </DialogContent>
        <DialogActions><Button onClick={() => setRoleDialog(false)}>取消</Button><Button variant="contained" onClick={saveRole}>保存</Button></DialogActions>
      </Dialog>

      <Dialog open={opDialog} onClose={() => setOpDialog(false)} maxWidth="xs" fullWidth>
        <DialogTitle>新增操作员</DialogTitle>
        <DialogContent dividers className="space-y-3">
          <TextField size="small" fullWidth required label="登录名" value={opForm.username} onChange={(e) => setOpForm({ ...opForm, username: e.target.value })} />
          <TextField size="small" fullWidth required label="姓名" value={opForm.displayName} onChange={(e) => setOpForm({ ...opForm, displayName: e.target.value })} />
          <TextField size="small" fullWidth type="password" label="初始密码" value={opForm.password} onChange={(e) => setOpForm({ ...opForm, password: e.target.value })} />
          <TextField size="small" fullWidth select label="角色" value={opForm.roleId} onChange={(e) => setOpForm({ ...opForm, roleId: e.target.value })}>
            {roles.map((r) => <MenuItem key={r.id} value={r.id}>{r.name}</MenuItem>)}
          </TextField>
          <Box>
            <Typography variant="caption" color="text.secondary">仓库数据范围（不选=全部仓库）</Typography>
            {warehouses.map((w) => (
              <FormControlLabel key={w.id} sx={{ display: 'block', ml: 0 }}
                control={<Checkbox size="small" checked={selectedWarehouses.includes(w.id)}
                  onChange={(e) => setSelectedWarehouses(e.target.checked ? [...selectedWarehouses, w.id] : selectedWarehouses.filter((id) => id !== w.id))} />}
                label={w.name} />
            ))}
          </Box>
        </DialogContent>
        <DialogActions><Button onClick={() => setOpDialog(false)}>取消</Button><Button variant="contained" onClick={saveOperator}>保存</Button></DialogActions>
      </Dialog>

      <Dialog open={pwdDialog} onClose={() => setPwdDialog(false)} maxWidth="xs" fullWidth>
        <DialogTitle>修改本人登录密码</DialogTitle>
        <DialogContent dividers className="space-y-3">
          <TextField size="small" fullWidth type="password" label="原密码" value={pwdForm.oldPassword} onChange={(e) => setPwdForm({ ...pwdForm, oldPassword: e.target.value })} />
          <TextField size="small" fullWidth type="password" label="新密码" value={pwdForm.newPassword} onChange={(e) => setPwdForm({ ...pwdForm, newPassword: e.target.value })} />
        </DialogContent>
        <DialogActions><Button onClick={() => setPwdDialog(false)}>取消</Button><Button variant="contained" onClick={changeOwnPassword}>确认修改</Button></DialogActions>
      </Dialog>
    </Paper>
  );
}
