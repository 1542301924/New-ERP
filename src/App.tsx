import { useCallback, useEffect, useState } from 'react';
import { Alert, CssBaseline, Snackbar, ThemeProvider } from '@mui/material';
import { db } from './db/database';
import { hasPermission } from './db/auth';
import { ensureSeeded } from './db/seed';
import { ensureBuiltInTemplates } from './db/repositories/templates';
import { ensureBaseline } from './sync/baseline';
import { buildTheme } from './theme';
import MainLayout, { type MenuKey } from './components/MainLayout';
import MobileLayout from './components/MobileLayout';
import { useIsMobile } from './mobile/useIsMobile';
import LoginPage from './pages/LoginPage';
import MobileHomePage from './pages/mobile/MobileHomePage';
import MobileQuickOrderPage from './pages/mobile/MobileQuickOrderPage';
import MobileStockPage from './pages/mobile/MobileStockPage';
import MobileReportsPage from './pages/mobile/MobileReportsPage';
import HomePage from './pages/HomePage';
import ProductPage from './pages/ProductPage';
import MasterDataPage, { type MasterMode } from './pages/MasterDataPage';
import SystemSettingsPage from './pages/SystemSettingsPage';
import OpeningStockPage from './pages/OpeningStockPage';
import DocumentPage from './pages/DocumentPage';
import ModulePage, { type ModuleEntry } from './pages/ModulePage';
import StockPage from './pages/StockPage';
import LedgerPage from './pages/LedgerPage';
import KitPage from './pages/KitPage';
import ReportsPage from './pages/ReportsPage';
import TemplatePage from './pages/TemplatePage';
import ReportCenterPage from './pages/ReportCenterPage';
import ReportViewPage from './pages/ReportViewPage';
import SyncPage from './pages/SyncPage';
import BackupPage from './pages/BackupPage';
import type { AccountSet, DocumentType, Operator, Role } from './db/types';

const INBOUND_ENTRIES: ModuleEntry[] = [
  { label: '采购入库单', desc: '采购到货入库并形成应付账款', docType: 'purchase_in' },
  { label: '采购退货单', desc: '退货给供货商并冲减应付账款', docType: 'purchase_return' },
  { label: '生产入库单', desc: '成品生产完工入库', docType: 'production_in' },
  { label: '次品返工单', desc: '次品返工后重新入库', docType: 'defect_rework' },
  { label: '顾客退货单', desc: '客户退货入库并冲减应收（需关联原单）', docType: 'customer_return' },
  { label: '部门退回单', desc: '部门领用退回入库', docType: 'dept_return' },
  { label: '库存盘盈单', desc: '盘点后盘盈调整入库', docType: 'stocktake_surplus' },
  { label: '期初入库建账', desc: '首次上线录入期初库存，打通库存闭环', action: 'opening' },
];

const OUTBOUND_ENTRIES: ModuleEntry[] = [
  { label: '商品销售单', desc: '销售开单，支持套件、赠品与条码', docType: 'sales' },
  { label: '顾客退货单', desc: '客户退货入库（需关联原销售单）', docType: 'customer_return' },
  { label: '部门领用单', desc: '部门领用出库', docType: 'dept_issue' },
  { label: '库存盘亏单', desc: '盘点后盘亏调整出库', docType: 'stocktake_loss' },
  { label: '出库统计表', desc: '出库汇总与成本分析', action: 'reports' },
  { label: '退库统计表', desc: '各类退货入库统计', action: 'reports' },
];

export default function App() {
  const [ready, setReady] = useState(false);
  const [operator, setOperator] = useState<Operator | null>(null);
  const [account, setAccount] = useState<AccountSet | null>(null);
  const [role, setRole] = useState<Role | undefined>(undefined);
  const [active, setActive] = useState<MenuKey>('home');
  const [docType, setDocType] = useState<DocumentType | null>(null);
  const [reportKey, setReportKey] = useState('');
  const [mode, setMode] = useState<'light' | 'dark'>('light');
  const [toast, setToast] = useState('');
  const [quickOrderType, setQuickOrderType] = useState<DocumentType>('sales');
  const isMobile = useIsMobile();

  const notify = useCallback((text: string) => setToast(text), []);

  const loadContext = useCallback(async (op: Operator) => {
    const accounts = await db.accountSets.toArray();
    const currentAccount = accounts.find((a) => a.id === op.accountId) ?? accounts[0];
    const currentRole = await db.roles.get(op.roleId);
    await ensureBuiltInTemplates(op.accountId);
    // 补登记同步基线：M4 之前写入的存量数据没有进过同步队列，
    // 不补登记的话首次同步推给主机的是空变更包。
    await ensureBaseline(currentAccount.accountId);
    setOperator(op);
    setAccount(currentAccount);
    setRole(currentRole);
  }, []);

  useEffect(() => {
    (async () => {
      await ensureSeeded();
      setReady(true);
    })();
  }, []);

  useEffect(() => {
    document.body.classList.toggle('theme-dark', mode === 'dark');
    return () => document.body.classList.remove('theme-dark');
  }, [mode]);

  useEffect(() => {
    function onHelp(event: KeyboardEvent) {
      if (event.key === 'F1') {
        event.preventDefault();
        notify('帮助文档与操作手册将在交付时提供');
      }
    }
    window.addEventListener('keydown', onHelp);
    return () => window.removeEventListener('keydown', onHelp);
  }, [notify]);

  const currentOperator = operator;
  const currentAccount = account;
  const theme = buildTheme(mode);

  if (!ready) return null;

  const can = (code: string) => currentOperator ? hasPermission(currentOperator, role, code) : false;

  function selectMenu(key: MenuKey) {
    setActive(key);
    setDocType(null);
  }

  function openQuickOrder(type: DocumentType = 'sales') {
    setQuickOrderType(type);
    setDocType(null);
    setActive('quickOrder');
  }

  function openDocument(type: DocumentType) {
    // 移动端统一走扫码/拍照移动开单页，桌面端保留完整表格开单页
    if (isMobile) { openQuickOrder(type); return; }
    setDocType(type);
    setActive(type === 'sales' || type === 'dept_issue' || type === 'stocktake_loss' ? 'outbound' : 'inbound');
  }

  function openReport(key: string) {
    setReportKey(key);
    setDocType(null);
    setActive('reportView');
  }

  function openAction(action: string) {
    if (action === 'opening') { setDocType(null); setActive('opening'); return; }
    if (action === 'reports') { setDocType(null); setActive('reports'); return; }
    if (action === 'product') { setDocType(null); setActive('product'); return; }
    if (action === 'kit') { setDocType(null); setActive('kit'); return; }
    notify('该功能将在后续里程碑开放');
  }

  function renderContent(op: Operator, acc: AccountSet) {
    if (docType) {
      return (
        <DocumentPage
          type={docType}
          operator={op}
          onNotify={notify}
          onBack={() => { setDocType(null); setActive(op.accountId ? 'home' : 'home'); }}
        />
      );
    }
    switch (active) {
      case 'home': return <HomePage onSelect={selectMenu} onNotify={notify} />;
      case 'product': return <ProductPage operator={op} onNotify={notify} onBack={() => selectMenu('home')} />;
      case 'supplier':
      case 'customer':
      case 'departments':
      case 'warehouses':
        return <MasterDataPage mode={active as MasterMode} operator={op} onNotify={notify} />;
      case 'opening':
        return <OpeningStockPage operator={op} onNotify={notify} />;
      case 'inbound':
        return (
          <ModulePage
            title="入库管理" desc="各类入库业务单据：采购入库、生产入库、退货入库与库存调整"
            entries={INBOUND_ENTRIES} onOpenDoc={openDocument} onAction={openAction} onNotify={notify}
          />
        );
      case 'outbound':
        return (
          <ModulePage
            title="出库管理" desc="商品销售开单、部门领用与库存盘亏出库"
            entries={OUTBOUND_ENTRIES} onOpenDoc={openDocument} onAction={openAction} onNotify={notify}
          />
        );
      case 'stock':
        return <StockPage operator={op} onNotify={notify} onOpenStocktake={openDocument} />;
      case 'reports':
        return <ReportsPage operator={op} onNotify={notify} />;
      case 'templates':
        return <TemplatePage operator={op} can={can} onNotify={notify} />;
      case 'reportCenter':
        return (
          <ReportCenterPage
            onOpenDoc={openDocument}
            onOpenReport={openReport}
          />
        );
      case 'reportView':
        return (
          <ReportViewPage reportKey={reportKey} operator={op} onNotify={notify}
            onBack={() => setActive('reportCenter')} />
        );
      case 'partners':
        return <LedgerPage operator={op} onNotify={notify} />;
      case 'kit':
        return <KitPage operator={op} onNotify={notify} />;
      case 'sync':
        return <SyncPage operator={op} account={acc} onNotify={notify} />;
      case 'backup':
        return <BackupPage operator={op} account={acc} onNotify={notify} />;
      case 'roles':
      case 'operators':
      case 'account':
      case 'logs':
      case 'system':
        return <SystemSettingsPage operator={op} account={acc}
          onAccountUpdated={async () => loadContext(op)} onNotify={notify}
          onOpenTemplates={() => selectMenu('templates')} />;
      default:
        return <HomePage onSelect={selectMenu} onNotify={notify} />;
    }
  }

  function renderMobileContent(op: Operator, acc: AccountSet) {
    if (docType) {
      return (
        <MobileQuickOrderPage operator={op} initialType={docType}
          onNotify={notify} onBack={() => { setDocType(null); setActive('home'); }} />
      );
    }
    if (active === 'quickOrder') {
      return (
        <MobileQuickOrderPage operator={op} initialType={quickOrderType}
          onNotify={notify} onBack={() => selectMenu('home')} />
      );
    }
    if (active === 'home') {
      return (
        <MobileHomePage accountName={acc.name} operatorName={op.displayName}
          onQuickOrder={openQuickOrder} onSelect={selectMenu} onNotify={notify} />
      );
    }
    if (active === 'stock') {
      return <MobileStockPage operator={op} onNotify={notify} onOpenDoc={openDocument} />;
    }
    if (active === 'reports' || active === 'reportCenter' || active === 'reportView') {
      return <MobileReportsPage operator={op} onNotify={notify} />;
    }
    return renderContent(op, acc);
  }

  const layoutProps = {
    operator: currentOperator!, account: currentAccount!, roleName: role?.name ?? '未分配角色',
    can, active, onSelect: selectMenu,
    mode, onToggleMode: () => setMode((m) => m === 'light' ? 'dark' : 'light'),
    onRelogin: () => { setOperator(null); setActive('home'); },
    onLogout: () => { setOperator(null); setActive('home'); },
    onNotify: notify,
  };

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      {!currentOperator || !currentAccount ? <LoginPage onLogin={loadContext} /> : (
        <>
          {isMobile ? (
            <MobileLayout {...layoutProps}
              hideBottomNav={active === 'quickOrder' || !!docType}>
              {renderMobileContent(currentOperator, currentAccount)}
            </MobileLayout>
          ) : (
            <MainLayout {...layoutProps}>
              {renderContent(currentOperator, currentAccount)}
            </MainLayout>
          )}
          <Snackbar open={!!toast} autoHideDuration={3500} onClose={() => setToast('')}
            anchorOrigin={{ vertical: isMobile ? 'top' : 'bottom', horizontal: 'center' }}
            sx={isMobile ? { top: 56 } : undefined}>
            <Alert severity="info" onClose={() => setToast('')} sx={{ width: '100%' }}>{toast}</Alert>
          </Snackbar>
        </>
      )}
    </ThemeProvider>
  );
}
