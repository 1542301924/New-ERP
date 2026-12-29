import { Box, Button, Chip, Typography } from '@mui/material';
import QrCodeScannerRoundedIcon from '@mui/icons-material/QrCodeScannerRounded';
import MoveToInboxOutlinedIcon from '@mui/icons-material/MoveToInboxOutlined';
import Inventory2OutlinedIcon from '@mui/icons-material/Inventory2Outlined';
import AssessmentOutlinedIcon from '@mui/icons-material/AssessmentOutlined';
import CloudSyncOutlinedIcon from '@mui/icons-material/CloudSyncOutlined';
import BackupOutlinedIcon from '@mui/icons-material/BackupOutlined';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import PaymentsOutlinedIcon from '@mui/icons-material/PaymentsOutlined';
import ArrowForwardRoundedIcon from '@mui/icons-material/ArrowForwardRounded';
import GetAppOutlinedIcon from '@mui/icons-material/GetAppOutlined';
import type { DocumentType } from '../../db/types';
import type { MenuKey } from '../../components/MainLayout';
import { CHAT_COLORS } from '../../theme';
import { canPromptInstall, isStandalone, promptInstall } from '../../pwa/register';

interface Props {
  accountName: string;
  operatorName: string;
  onQuickOrder: (type?: DocumentType) => void;
  onSelect: (key: MenuKey) => void;
  onNotify: (text: string) => void;
}

const QUICK_ACTIONS: { label: string; desc: string; type?: DocumentType; menu?: MenuKey; icon: React.ReactNode }[] = [
  { label: '销售开单', desc: '扫码 / 拍照 / 选商品', type: 'sales', icon: <QrCodeScannerRoundedIcon /> },
  { label: '采购入库', desc: '到货验收与入库', type: 'purchase_in', icon: <MoveToInboxOutlinedIcon /> },
  { label: '库存查询', desc: '实时库存与预警', menu: 'stock', icon: <Inventory2OutlinedIcon /> },
  { label: '统计报表', desc: '进销存与毛利', menu: 'reports', icon: <AssessmentOutlinedIcon /> },
];

const LINKS: { label: string; key: MenuKey; icon: React.ReactNode }[] = [
  { label: '入库管理', key: 'inbound', icon: <MoveToInboxOutlinedIcon fontSize="small" /> },
  { label: '出库管理', key: 'outbound', icon: <QrCodeScannerRoundedIcon fontSize="small" /> },
  { label: '商品管理', key: 'product', icon: <Inventory2OutlinedIcon fontSize="small" /> },
  { label: '往来帐款', key: 'partners', icon: <PaymentsOutlinedIcon fontSize="small" /> },
  { label: '局域网同步', key: 'sync', icon: <CloudSyncOutlinedIcon fontSize="small" /> },
  { label: '数据备份与还原', key: 'backup', icon: <BackupOutlinedIcon fontSize="small" /> },
  { label: '系统设置', key: 'system', icon: <SettingsOutlinedIcon fontSize="small" /> },
];

export default function MobileHomePage({ accountName, operatorName, onQuickOrder, onSelect, onNotify }: Props) {
  async function handleInstall() {
    const ok = await promptInstall();
    onNotify(ok ? '已发起安装，可在桌面或主屏幕打开' : '可通过浏览器菜单「添加到主屏幕」安装');
  }

  return (
    <Box>
      <Box sx={{ mb: 2 }}>
        <Typography sx={{ fontSize: 22, fontWeight: 600, letterSpacing: '-0.02em' }}>
          今天想管理什么？
        </Typography>
        <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mt: 0.5 }}>
          {accountName} · {operatorName} · 离线优先，断网照常开单
        </Typography>
        {!isStandalone() && canPromptInstall() && (
          <Button size="small" variant="outlined" startIcon={<GetAppOutlinedIcon />}
            onClick={handleInstall} sx={{ mt: 1.5, minHeight: 36 }}>
            安装到桌面 / 主屏幕
          </Button>
        )}
      </Box>

      <Box className="grid grid-cols-2 gap-2 mb-3">
        {QUICK_ACTIONS.map((action) => (
          <button key={action.label} className="chat-panel p-3 text-left"
            style={{ cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: 8, minHeight: 104 }}
            onClick={() => action.type ? onQuickOrder(action.type) : action.menu && onSelect(action.menu)}>
            <Box sx={{ color: 'text.secondary', display: 'flex' }}>{action.icon}</Box>
            <Box>
              <Typography sx={{ fontSize: 14.5, fontWeight: 600 }}>{action.label}</Typography>
              <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mt: 0.3 }}>{action.desc}</Typography>
            </Box>
          </button>
        ))}
      </Box>

      <Box className="chat-panel p-2">
        <Box className="flex items-center justify-between px-2 pt-1 pb-1.5">
          <Typography sx={{ fontSize: 13.5, fontWeight: 600 }}>常用功能</Typography>
          <Chip size="small" label="摄像头 · 蓝牙热敏" sx={{ height: 22, fontSize: 10.5 }} />
        </Box>
        {LINKS.map((item) => (
          <button key={item.label} className="chat-nav-item" style={{ minHeight: 46 }}
            onClick={() => onSelect(item.key)}>
            <span className="chat-nav-icon">{item.icon}</span>
            <span className="truncate">{item.label}</span>
            <ArrowForwardRoundedIcon sx={{ fontSize: 15, ml: 'auto', color: CHAT_COLORS.muted }} />
          </button>
        ))}
      </Box>
    </Box>
  );
}
