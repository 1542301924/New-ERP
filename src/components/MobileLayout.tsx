import { useEffect, useState, type ReactNode } from 'react';
import {
  Box, Chip, Divider, Drawer, IconButton, Menu, MenuItem, Typography,
} from '@mui/material';
import HomeRoundedIcon from '@mui/icons-material/HomeRounded';
import QrCodeScannerRoundedIcon from '@mui/icons-material/QrCodeScannerRounded';
import Inventory2OutlinedIcon from '@mui/icons-material/Inventory2Outlined';
import BarChartOutlinedIcon from '@mui/icons-material/BarChartOutlined';
import MenuRoundedIcon from '@mui/icons-material/MenuRounded';
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined';
import DarkModeOutlinedIcon from '@mui/icons-material/DarkModeOutlined';
import CloudSyncOutlinedIcon from '@mui/icons-material/CloudSyncOutlined';
import BackupOutlinedIcon from '@mui/icons-material/BackupOutlined';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import LogoutOutlinedIcon from '@mui/icons-material/LogoutOutlined';
import WifiOffRoundedIcon from '@mui/icons-material/WifiOffRounded';
import {
  MAIN_MENUS, QUICK_LINKS, SETTINGS_KEYS, TITLE_MAP, type MenuKey,
} from './MainLayout';
import { CHAT_COLORS } from '../theme';
import { pendingCount } from '../sync/capture';
import type { AccountSet, Operator } from '../db/types';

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
  /** 开单页自带底部结算栏时隐藏底部导航，避免重叠 */
  hideBottomNav?: boolean;
  children: ReactNode;
}

/** 移动端浏览器布局：顶部精简栏 + 底部 5 Tab + 全功能抽屉 */
export default function MobileLayout({
  operator, account, roleName, can, active, onSelect, mode, onToggleMode,
  onRelogin, onLogout, hideBottomNav, children,
}: Props) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' ? true : navigator.onLine);
  const [pending, setPending] = useState(0);

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      try {
        const n = await pendingCount(account.id);
        if (!cancelled) setPending(n);
      } catch {
        // 首次初始化时同步表可能尚未就绪
      }
    };
    void refresh();
    const timer = window.setInterval(refresh, 5000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [account.id]);

  const isActive = (key: MenuKey) =>
    active === key
    || (key === 'system' && SETTINGS_KEYS.includes(active))
    || (key === 'reports' && (active === 'reportCenter' || active === 'reportView'));

  const navItems: { key: MenuKey | 'more'; label: string; icon: ReactNode; onClick?: () => void }[] = [
    { key: 'home', label: '工作台', icon: <HomeRoundedIcon /> },
    { key: 'quickOrder', label: '开单', icon: <QrCodeScannerRoundedIcon /> },
    { key: 'stock', label: '库存', icon: <Inventory2OutlinedIcon /> },
    { key: 'reports', label: '报表', icon: <BarChartOutlinedIcon /> },
    { key: 'more', label: '更多', icon: <MenuRoundedIcon />, onClick: () => setDrawerOpen(true) },
  ];

  function navigate(key: MenuKey) {
    onSelect(key);
    setDrawerOpen(false);
  }

  const drawer = (
    <Box sx={{ width: 280, height: '100%', display: 'flex', flexDirection: 'column', bgcolor: CHAT_COLORS.sidebar }}>
      <Box className="flex items-center gap-2 px-4 py-3" sx={{ borderBottom: `1px solid ${CHAT_COLORS.border}` }}>
        <Box sx={{
          width: 30, height: 30, borderRadius: '50%', bgcolor: CHAT_COLORS.accent,
          color: CHAT_COLORS.bg, display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontSize: 14, fontWeight: 600,
        }}>进</Box>
        <Box className="min-w-0 flex-1">
          <Typography noWrap sx={{ fontSize: 14, fontWeight: 600 }}>进销存管理</Typography>
          <Typography noWrap sx={{ fontSize: 11, color: 'text.secondary' }}>{account.name}</Typography>
        </Box>
        <IconButton size="small" onClick={() => setDrawerOpen(false)}><MenuRoundedIcon fontSize="small" /></IconButton>
      </Box>
      <Box className="flex-1 overflow-auto px-2 py-2">
        <Typography sx={{ px: 1.5, py: 1, fontSize: 11, fontWeight: 600, color: 'text.secondary' }}>业务模块</Typography>
        {MAIN_MENUS.filter((m) => can(m.permission)).map((m) => (
          <button key={m.key} className={`chat-nav-item ${isActive(m.key) ? 'active' : ''}`}
            style={{ minHeight: 44 }} onClick={() => navigate(m.key)}>
            <span className="chat-nav-icon">{m.icon}</span>
            <span className="truncate">{m.label}</span>
          </button>
        ))}
        <Divider sx={{ my: 1.5 }} />
        <Typography sx={{ px: 1.5, pb: 1, fontSize: 11, fontWeight: 600, color: 'text.secondary' }}>常用功能</Typography>
        <button className={`chat-nav-item ${isActive('quickOrder') ? 'active' : ''}`}
          style={{ minHeight: 44 }} onClick={() => navigate('quickOrder')}>
          <span className="chat-nav-icon"><QrCodeScannerRoundedIcon fontSize="small" /></span>
          <span>移动扫码开单</span>
        </button>
        {QUICK_LINKS.map((item) => (
          <button key={item.key} className={`chat-nav-item ${isActive(item.key) ? 'active' : ''}`}
            style={{ minHeight: 44 }} onClick={() => navigate(item.key)}>
            <span className="chat-nav-icon">{item.icon}</span>
            <span className="truncate">{item.label}</span>
          </button>
        ))}
      </Box>
      <Box sx={{ borderTop: `1px solid ${CHAT_COLORS.border}`, p: 2 }}>
        <Typography sx={{ fontSize: 12, fontWeight: 600 }}>{operator.displayName} · {roleName}</Typography>
        <Typography sx={{ fontSize: 11, color: 'text.secondary', mt: 0.4 }}>离线优先 · 数据存本机</Typography>
      </Box>
    </Box>
  );

  return (
    <Box className="flex flex-col h-screen" sx={{ bgcolor: 'background.default' }}>
      {/* 顶部栏（含刘海屏安全区） */}
      <Box sx={{
        flexShrink: 0, px: 1.5, pt: 'calc(8px + env(safe-area-inset-top))', pb: 1,
        borderBottom: `1px solid ${CHAT_COLORS.border}`, bgcolor: 'background.paper',
      }}>
        <Box className="flex items-center gap-1.5">
          <IconButton size="small" onClick={() => setDrawerOpen(true)} aria-label="打开菜单">
            <MenuRoundedIcon />
          </IconButton>
          <Typography noWrap sx={{ fontSize: 15, fontWeight: 600, flex: 1 }}>
            {TITLE_MAP[active] ?? '工作台'}
          </Typography>
          {!online && <Chip size="small" icon={<WifiOffRoundedIcon sx={{ fontSize: 14 }} />}
            label="离线" sx={{ height: 24, fontSize: 11 }} />}
          {pending > 0 && <Chip size="small" label={`待同步 ${pending}`}
            sx={{ height: 24, fontSize: 11, bgcolor: CHAT_COLORS.hover }} />}
          <IconButton size="small" onClick={onToggleMode} aria-label="切换明暗主题">
            {mode === 'light' ? <DarkModeOutlinedIcon fontSize="small" /> : <LightModeOutlinedIcon fontSize="small" />}
          </IconButton>
          <IconButton size="small" onClick={(e) => setMenuAnchor(e.currentTarget)} aria-label="更多">
            <MenuRoundedIcon fontSize="small" />
          </IconButton>
        </Box>
      </Box>

      {/* 内容区 */}
      <Box className="flex-1 overflow-auto" sx={{ px: 1.5, pt: 1.5, pb: 2 }}>
        {children}
      </Box>

      {/* 底部导航（含手势区安全区）；开单页由自带结算栏接管底部 */}
      {!hideBottomNav && (
        <Box sx={{
          flexShrink: 0, display: 'flex', borderTop: `1px solid ${CHAT_COLORS.border}`,
          bgcolor: 'background.paper', pb: 'env(safe-area-inset-bottom)',
        }}>
          {navItems.map((item) => {
            const selected = item.key !== 'more' && isActive(item.key);
            return (
              <button key={item.key} onClick={() => item.onClick ? item.onClick() : navigate(item.key as MenuKey)}
                style={{
                  flex: 1, minHeight: 58, border: 0, background: 'transparent', cursor: 'pointer',
                  display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 2,
                  color: selected ? 'var(--chat-ink)' : 'var(--chat-muted)',
                  fontWeight: selected ? 600 : 450, fontSize: 11,
                }}>
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </Box>
      )}

      <Drawer open={drawerOpen} onClose={() => setDrawerOpen(false)}
        PaperProps={{ sx: { width: 280, border: 0 } }}>
        {drawer}
      </Drawer>

      <Menu anchorEl={menuAnchor} open={!!menuAnchor} onClose={() => setMenuAnchor(null)}
        anchorOrigin={{ vertical: 'top', horizontal: 'right' }}
        transformOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        PaperProps={{ sx: { borderRadius: 2, minWidth: 180, border: `1px solid ${CHAT_COLORS.border}` } }}>
        <MenuItem disabled sx={{ fontSize: 12 }}>{account.name} · {operator.displayName}</MenuItem>
        <Divider />
        <MenuItem sx={{ fontSize: 13, gap: 1.5 }} onClick={() => { setMenuAnchor(null); navigate('sync'); }}>
          <CloudSyncOutlinedIcon fontSize="small" />局域网同步
        </MenuItem>
        <MenuItem sx={{ fontSize: 13, gap: 1.5 }} onClick={() => { setMenuAnchor(null); navigate('backup'); }}>
          <BackupOutlinedIcon fontSize="small" />数据备份
        </MenuItem>
        <MenuItem sx={{ fontSize: 13, gap: 1.5 }} onClick={() => { setMenuAnchor(null); onRelogin(); }}>
          <RefreshRoundedIcon fontSize="small" />重新登录
        </MenuItem>
        <MenuItem sx={{ fontSize: 13, gap: 1.5 }} onClick={() => { setMenuAnchor(null); onLogout(); }}>
          <LogoutOutlinedIcon fontSize="small" />退出系统
        </MenuItem>
      </Menu>
    </Box>
  );
}
