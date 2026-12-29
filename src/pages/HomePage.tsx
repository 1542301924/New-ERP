import { Box, Chip, Typography } from '@mui/material';
import ArrowForwardRoundedIcon from '@mui/icons-material/ArrowForwardRounded';
import MoveToInboxOutlinedIcon from '@mui/icons-material/MoveToInboxOutlined';
import OutboxOutlinedIcon from '@mui/icons-material/OutboxOutlined';
import Inventory2OutlinedIcon from '@mui/icons-material/Inventory2Outlined';
import AssessmentOutlinedIcon from '@mui/icons-material/AssessmentOutlined';
import AccountBalanceWalletOutlinedIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import type { MenuKey } from '../components/MainLayout';
import { CHAT_COLORS } from '../theme';

interface Props {
  onSelect: (key: MenuKey) => void;
  onNotify: (text: string) => void;
}

const SECTIONS: {
  title: string;
  desc: string;
  icon: React.ReactNode;
  items: { label: string; key?: MenuKey; todo?: string }[];
}[] = [
  {
    title: '入库管理', desc: '期初建账与各类入库业务', icon: <MoveToInboxOutlinedIcon fontSize="small" />,
    items: [
      { label: '期初入库建账', key: 'opening' },
      { label: '采购入库单', key: 'inbound' }, { label: '采购退货单', key: 'inbound' },
      { label: '生产入库单', key: 'inbound' }, { label: '次品返工单', key: 'inbound' },
      { label: '入库统计表', key: 'reports' },
    ],
  },
  {
    title: '出库管理', desc: '销售开单、退货与领用', icon: <OutboxOutlinedIcon fontSize="small" />,
    items: [
      { label: '商品销售单', key: 'outbound' }, { label: '顾客退货单', key: 'outbound' },
      { label: '部门领用单', key: 'outbound' }, { label: '库存盘亏单', key: 'stock' },
      { label: '出库统计表', key: 'reports' }, { label: '退库统计表', key: 'reports' },
    ],
  },
  {
    title: '库存管理', desc: '库存查询、盘点与预警', icon: <Inventory2OutlinedIcon fontSize="small" />,
    items: [
      { label: '商品库存', key: 'stock' }, { label: '库存盘点单', key: 'stock' },
      { label: '库存报警', key: 'stock' },
    ],
  },
  {
    title: '统计报表', desc: '进销存、成本、毛利与打印设计', icon: <AssessmentOutlinedIcon fontSize="small" />,
    items: [
      { label: '进销存汇总表', key: 'reportCenter' }, { label: '发货成本汇总表', key: 'reportCenter' },
      { label: '销售毛利汇总表', key: 'reportCenter' }, { label: '收货对账单', key: 'reportCenter' },
      { label: '发货对账单', key: 'reportCenter' },
      { label: '中文报表设计', key: 'templates' },
    ],
  },
  {
    title: '往来帐款', desc: '应收应付与收付款登记', icon: <AccountBalanceWalletOutlinedIcon fontSize="small" />,
    items: [
      { label: '应收帐表', key: 'partners' }, { label: '应付帐表', key: 'partners' },
      { label: '收款登记表', key: 'partners' }, { label: '付款登记表', key: 'partners' },
    ],
  },
  {
    title: '系统设置', desc: '基础资料、角色权限与账套', icon: <SettingsOutlinedIcon fontSize="small" />,
    items: [
      { label: '商品管理', key: 'product' }, { label: '材料套件BOM', key: 'kit' },
      { label: '供货商设置', key: 'supplier' },
      { label: '客户设置', key: 'customer' }, { label: '部门管理', key: 'departments' },
      { label: '角色管理', key: 'roles' }, { label: '操作员设置', key: 'operators' },
      { label: '帐套管理', key: 'account' }, { label: '查看日志', key: 'logs' },
      { label: '报表设计', todo: '中文打印模板与报表设计将在 M3 开放' },
    ],
  },
];

export default function HomePage({ onSelect, onNotify }: Props) {
  return (
    <Box>
      <Box className="text-center" sx={{ mb: 6, mt: { xs: 1, md: 4 } }}>
        <Typography sx={{ fontSize: { xs: 26, md: 32 }, fontWeight: 600, letterSpacing: '-0.025em' }}>
          今天想管理什么？
        </Typography>
        <Typography sx={{ fontSize: 14, color: 'text.secondary', mt: 1.5 }}>
          完整保留六大业务模块与功能入口 · 已开放单据开单、库存内核、往来帐款、24 张报表与中文打印模板
        </Typography>
        <Chip size="small" label="打印模板中心：可视化拖拽 + 中文源码视图，支持多联与 PDF / HTML / 图片导出"
          sx={{ mt: 2, bgcolor: CHAT_COLORS.hover, color: 'text.secondary', fontSize: 11.5, height: 24 }} />
      </Box>

      <Box className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-4">
        {SECTIONS.map((section) => (
          <Box key={section.title} className="chat-panel p-5 flex flex-col">
            <Box className="flex items-start justify-between mb-1">
              <Box className="flex items-center gap-2">
                <Box sx={{ color: 'text.secondary', display: 'flex' }}>{section.icon}</Box>
                <Typography sx={{ fontSize: 15, fontWeight: 600 }}>{section.title}</Typography>
              </Box>
              <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{section.items.length} 项</Typography>
            </Box>
            <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mb: 2 }}>{section.desc}</Typography>
            <Box sx={{ borderTop: `1px solid ${CHAT_COLORS.border}`, pt: 1 }}>
              {section.items.map((item) => (
                <button key={item.label} className="chat-nav-item" style={{ padding: '7px 8px', fontSize: 13 }}
                  onClick={() => item.key ? onSelect(item.key) : onNotify(item.todo ?? `「${item.label}」将在后续里程碑开放`)}>
                  <span className="truncate" style={{ color: item.todo ? CHAT_COLORS.muted : undefined }}>{item.label}</span>
                  <ArrowForwardRoundedIcon sx={{ fontSize: 14, ml: 'auto', color: CHAT_COLORS.muted, opacity: item.todo ? 0.4 : 0.8 }} />
                </button>
              ))}
            </Box>
          </Box>
        ))}
      </Box>
    </Box>
  );
}
