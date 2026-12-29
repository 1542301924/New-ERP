import { useState, type ReactNode } from 'react';
import {
  Box, Chip, Divider, Drawer, IconButton, Menu, MenuItem, Tooltip, Typography,
} from '@mui/material';
import MenuRoundedIcon from '@mui/icons-material/MenuRounded';
import ChevronLeftRoundedIcon from '@mui/icons-material/ChevronLeftRounded';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import HomeOutlinedIcon from '@mui/icons-material/HomeOutlined';
import MoveToInboxOutlinedIcon from '@mui/icons-material/MoveToInboxOutlined';
import OutboxOutlinedIcon from '@mui/icons-material/OutboxOutlined';
import Inventory2OutlinedIcon from '@mui/icons-material/Inventory2Outlined';
import BarChartOutlinedIcon from '@mui/icons-material/BarChartOutlined';
import PaymentsOutlinedIcon from '@mui/icons-material/PaymentsOutlined';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined';
import DarkModeOutlinedIcon from '@mui/icons-material/DarkModeOutlined';
import MoreHorizRoundedIcon from '@mui/icons-material/MoreHorizRounded';
import StickyNote2OutlinedIcon from '@mui/icons-material/StickyNote2Outlined';
import SearchOutlinedIcon from '@mui/icons-material/SearchOutlined';
import HelpOutlineOutlinedIcon from '@mui/icons-material/HelpOutlineOutlined';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import LogoutOutlinedIcon from '@mui/icons-material/LogoutOutlined';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import PasswordOutlinedIcon from '@mui/icons-material/PasswordOutlined';
import PrintOutlinedIcon from '@mui/icons-material/PrintOutlined';
import CloudSyncOutlinedIcon from '@mui/icons-material/CloudSyncOutlined';
import BackupOutlinedIcon from '@mui/icons-material/BackupOutlined';
import type { AccountSet, Operator } from '../db/types';
import { CHAT_COLORS } from '../theme';

export type MenuKey =
  | 'home' | 'product' | 'supplier' | 'customer' | 'inbound' | 'opening'
  | 'outbound' | 'stock' | 'reports' | 'partners' | 'system' | 'roles'
  | 'operators' | 'departments' | 'warehouses' | 'account' | 'logs' | 'kit'
  | 'templates' | 'reportCenter' | 'reportView' | 'sync' | 'backup' | 'quickOrder';

/** 六大模块顺序与参考图一致 */
export const MAIN_MENUS: { key: MenuKey; label: string; icon: ReactNode; permission: string }[] = [
  { key: 'inbound', label: '入库管理', icon: <MoveToInboxOutlinedIcon fontSize="small" />, permission: 'menu.inbound' },
  { key: 'outbound', label: '出库管理', icon: <OutboxOutlinedIcon fontSize="small" />, permission: 'menu.outbound' },
  { key: 'stock', label: '库存管理', icon: <Inventory2OutlinedIcon fontSize="small" />, permission: 'menu.stock' },
  { key: 'reports', label: '统计报表', icon: <BarChartOutlinedIcon fontSize="small" />, permission: 'menu.reports' },
  { key: 'partners', label: '往来帐款', icon: <PaymentsOutlinedIcon fontSize="small" />, permission: 'menu.partners' },
  { key: 'system', label: '系统设置', icon: <SettingsOutlinedIcon fontSize="small" />, permission: 'menu.system' },
];

export const QUICK_LINKS: { key: MenuKey; label: string; icon: ReactNode }[] = [
  { key: 'product', label: '商品管理', icon: <Inventory2OutlinedIcon fontSize="small" /> },
  { key: 'kit', label: '材料套件BOM', icon: <Inventory2OutlinedIcon fontSize="small" /> },
  { key: 'supplier', label: '供货商设置', icon: <PaymentsOutlinedIcon fontSize="small" /> },
  { key: 'customer', label: '客户设置', icon: <PaymentsOutlinedIcon fontSize="small" /> },
  { key: 'opening', label: '期初入库建账', icon: <AddRoundedIcon fontSize="small" /> },
  { key: 'templates', label: '打印模板中心', icon: <PrintOutlinedIcon fontSize="small" /> },
  { key: 'reportCenter', label: '报表中心', icon: <BarChartOutlinedIcon fontSize="small" /> },
  { key: 'sync', label: '局域网同步', icon: <CloudSyncOutlinedIcon fontSize="small" /> },
  { key: 'backup', label: '数据备份', icon: <BackupOutlinedIcon fontSize="small" /> },
];

export const TITLE_MAP: Partial<Record<MenuKey, string>> = {
  home: '工作台',
  product: '商品管理', supplier: '供货商设置', customer: '客户设置',
  departments: '部门管理', warehouses: '仓库设置', kit: '材料套件BOM',
  inbound: '入库管理', outbound: '出库管理', stock: '库存管理',
  reports: '统计报表', partners: '往来帐款', system: '系统设置',
  roles: '角色管理', operators: '操作员设置', account: '帐套管理', logs: '查看日志',
  opening: '期初入库建账', templates: '打印模板中心', reportCenter: '报表中心', reportView: '报表查看',
  sync: '局域网同步', backup: '数据备份与还原', quickOrder: '移动开单',
};

export const SETTINGS_KEYS: MenuKey[] = ['product', 'supplier', 'customer', 'roles', 'operators', 'departments', 'warehouses', 'account', 'logs'];

interface Props {
  operator: Operator;
  account: AccountSet;
  roleName: string;
  can: (code: string) => boolean;
  active: MenuKey;
  onSelect: (key: MenuKey) => void;
  mode: 'light' | 'dark';
  onToggleMode: () => void;
  onRelogin: () => void;
  onLogout: () => void;
  onNotify: (text: string) => void;
  children: ReactNode;
}

export default function MainLayout({
  operator, account, roleName, can, active, onSelect, mode, onToggleMode,
  onRelogin, onLogout, onNotify, children,
}: Props) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);

  const isActive = (key: MenuKey) =>
    active === key || (key === 'system' && SETTINGS_KEYS.includes(active));

  const quickActions = [
    { label: '便笺记录', icon: <StickyNote2OutlinedIcon fontSize="small" />, action: () => onNotify('便笺记录将在后续版本开放') },
    { label: '单据查询', icon: <SearchOutlinedIcon fontSize="small" />, action: () => onNotify('单据查询将在 M2 单据模块开放') },
    { label: '修改密码', icon: <PasswordOutlinedIcon fontSize="small" />, action: () => onNotify('请在「系统设置 → 操作员设置」中修改密码') },
    { label: '入门操作', icon: <HelpOutlineOutlinedIcon fontSize="small" />, action: () => onNotify('操作手册将在交付时提供') },
    { label: '重新登录', icon: <RefreshRoundedIcon fontSize="small" />, action: onRelogin },
    { label: '锁定屏幕', icon: <LockOutlinedIcon fontSize="small" />, action: onRelogin },
    { label: '退出系统', icon: <LogoutOutlinedIcon fontSize="small" />, action: onLogout },
  ];

  function navigate(key: MenuKey) {
    onSelect(key);
    setMobileOpen(false);
  }

  const sidebar = (
    <Box sx={{
      width: collapsed ? 72 : 268, height: '100%', display: 'flex', flexDirection: 'column',
      bgcolor: CHAT_COLORS.sidebar, borderRight: `1px solid ${CHAT_COLORS.border}`,
      transition: 'width .18s ease', flexShrink: 0,
    }}>
      {/* 顶部：品牌 + 收起 */}
      <Box className="flex items-center justify-between px-3 pt-3 pb-2">
        {!collapsed && (
          <Box className="flex items-center gap-2.5 min-w-0">
            <Box sx={{
              width: 30, height: 30, borderRadius: '50%', bgcolor: CHAT_COLORS.accent,
              color: CHAT_COLORS.bg, display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 14, fontWeight: 600, flexShrink: 0,
            }}>进</Box>
            <Typography noWrap sx={{ fontSize: 14, fontWeight: 600, color: 'text.primary' }}>进销存管理</Typography>
          </Box>
        )}
        <Tooltip title={collapsed ? '展开侧栏' : '收起侧栏'}>
          <IconButton size="small" onClick={() => setCollapsed((v) => !v)}>
            {collapsed ? <MenuRoundedIcon fontSize="small" /> : <ChevronLeftRoundedIcon fontSize="small" />}
          </IconButton>
        </Tooltip>
      </Box>

      {/* 新建 / 工作台（对应 ChatGPT「新聊天」入口） */}
      <Box className="px-3 pb-2">
        <button className="chat-soft-button" style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: collapsed ? 'center' : 'flex-start', gap: 9, height: 38 }}
          onClick={() => navigate('home')} title="返回工作台">
          <AddRoundedIcon sx={{ fontSize: 18 }} />
          {!collapsed && <span>返回工作台</span>}
        </button>
      </Box>

      {/* 导航分组 */}
      <Box className="flex-1 overflow-auto px-2 pb-3">
        {!collapsed && (
          <Typography sx={{ px: 1.5, pt: 1.5, pb: 0.8, fontSize: 11, fontWeight: 600, letterSpacing: '.04em', color: 'text.secondary' }}>
            业务模块
          </Typography>
        )}
        {MAIN_MENUS.filter((m) => can(m.permission)).map((m) => (
          <Tooltip key={m.key} title={collapsed ? m.label : ''} placement="right">
            <button className={`chat-nav-item ${isActive(m.key) ? 'active' : ''}`}
              style={{ justifyContent: collapsed ? 'center' : 'flex-start', padding: collapsed ? '10px 0' : undefined }}
              onClick={() => navigate(m.key)}>
              <span className="chat-nav-icon">{m.icon}</span>
              {!collapsed && <span className="truncate">{m.label}</span>}
            </button>
          </Tooltip>
        ))}

        <Divider sx={{ my: 1.5, mx: 1 }} />
        {!collapsed && (
          <Typography sx={{ px: 1.5, pb: 0.8, fontSize: 11, fontWeight: 600, letterSpacing: '.04em', color: 'text.secondary' }}>
            常用功能
          </Typography>
        )}
        {QUICK_LINKS.map((item) => (
          <Tooltip key={item.key} title={collapsed ? item.label : ''} placement="right">
            <button className={`chat-nav-item ${isActive(item.key) ? 'active' : ''}`}
              style={{ justifyContent: collapsed ? 'center' : 'flex-start', padding: collapsed ? '10px 0' : undefined }}
              onClick={() => navigate(item.key)}>
              <span className="chat-nav-icon">{item.icon}</span>
              {!collapsed && <span className="truncate">{item.label}</span>}
            </button>
          </Tooltip>
        ))}
      </Box>

      {/* 侧栏底部：账套 + 操作员 + 主题 + 更多（收纳参考图顶部快捷栏与状态栏） */}
      <Box sx={{ borderTop: `1px solid ${CHAT_COLORS.border}`, p: collapsed ? 1.5 : 2 }}>
        {!collapsed && (
          <Box className="mb-2">
            <Typography noWrap sx={{ fontSize: 12, fontWeight: 600, color: 'text.primary' }}>{account.name}</Typography>
            <Typography sx={{ fontSize: 11, color: 'text.secondary', mt: 0.3 }}>离线优先 · 数据存本机</Typography>
          </Box>
        )}
        <Box className="flex items-center gap-1">
          <Box sx={{
            width: 30, height: 30, borderRadius: '50%', flexShrink: 0,
            bgcolor: CHAT_COLORS.hover, color: 'text.primary',
            display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, fontWeight: 600,
          }}>{operator.displayName.slice(0, 1)}</Box>
          {!collapsed && (
            <Box className="min-w-0 flex-1">
              <Typography noWrap sx={{ fontSize: 12.5, fontWeight: 600, lineHeight: 1.3 }}>{operator.displayName}</Typography>
              <Typography noWrap sx={{ fontSize: 11, color: 'text.secondary', lineHeight: 1.3 }}>{roleName}</Typography>
            </Box>
          )}
          <Tooltip title="切换明暗主题">
            <IconButton size="small" onClick={onToggleMode}>
              {mode === 'light' ? <DarkModeOutlinedIcon fontSize="small" /> : <LightModeOutlinedIcon fontSize="small" />}
            </IconButton>
          </Tooltip>
          <Tooltip title="更多操作">
            <IconButton size="small" onClick={(e) => setMenuAnchor(e.currentTarget)}>
              <MoreHorizRoundedIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        </Box>
      </Box>
    </Box>
  );

  return (
    <Box className="flex h-screen" sx={{ bgcolor: 'background.default', color: 'text.primary' }}>
      <Box className="hidden md:block">{sidebar}</Box>
      <Drawer open={mobileOpen} onClose={() => setMobileOpen(false)} sx={{ '& .MuiDrawer-paper': { width: 268, border: 0 } }}>
        {sidebar}
      </Drawer>

      <Box className="flex-1 min-w-0 flex flex-col">
        {/* 极简顶栏 */}
        <Box sx={{
          height: 56, flexShrink: 0, px: { xs: 2, md: 4 },
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          borderBottom: `1px solid ${CHAT_COLORS.border}`,
        }}>
          <Box className="flex items-center gap-2 min-w-0">
            <IconButton size="small" className="md:hidden" onClick={() => setMobileOpen(true)}>
              <MenuRoundedIcon fontSize="small" />
            </IconButton>
            <HomeOutlinedIcon sx={{ fontSize: 17, color: 'text.secondary' }} />
            <Typography noWrap sx={{ fontSize: 13, color: 'text.secondary' }}>
              进销存 / {TITLE_MAP[active] ?? '工作台'}
            </Typography>
          </Box>
          <Box className="flex items-center gap-1.5">
            <Chip size="small" label={`${account.name} · ${operator.displayName}`}
              sx={{ bgcolor: CHAT_COLORS.hover, color: 'text.secondary', height: 26, fontSize: 11.5 }} />
          </Box>
        </Box>

        {/* 居中内容区：充足留白，最大宽度约束 */}
        <Box className="flex-1 overflow-auto">
          <Box sx={{ width: '100%', maxWidth: 1160, mx: 'auto', px: { xs: 2, md: 5 }, pt: { xs: 3, md: 6 }, pb: 8 }}>
            {children}
          </Box>
        </Box>
      </Box>

      <Menu anchorEl={menuAnchor} open={!!menuAnchor} onClose={() => setMenuAnchor(null)}
        anchorOrigin={{ vertical: 'top', horizontal: 'right' }}
        transformOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        PaperProps={{ sx: { borderRadius: 2, border: `1px solid ${CHAT_COLORS.border}`, minWidth: 190, mt: 0.5 } }}>
        <MenuItem disabled sx={{ fontSize: 12, color: 'text.secondary' }}>
          {account.name} · {operator.displayName}（{roleName}）
        </MenuItem>
        <Divider />
        {quickActions.map((item) => (
          <MenuItem key={item.label} sx={{ fontSize: 13, gap: 1.5 }} onClick={() => {
            setMenuAnchor(null);
            item.action();
          }}>
            {item.icon}{item.label}
          </MenuItem>
        ))}
        <Divider />
        <MenuItem disabled sx={{ fontSize: 11, color: 'text.secondary' }}>中文打印参数 · 离线可用</MenuItem>
      </Menu>
    </Box>
  );
}
