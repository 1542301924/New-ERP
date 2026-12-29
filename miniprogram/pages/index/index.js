const store = require('../../utils/store');
const report = require('../../utils/stockReportData');
const theme = require('../../utils/theme');
const { formatMilliYuan, formatMilliQty } = require('../../utils/money');
const { DOCUMENT_LABEL } = require('../../utils/numbering');

Page({
  data: {
    theme: 'light',
    accountName: '系统默认账套',
    companyName: '',
    warehouseCount: 0,
    productCount: 0,
    alarmCount: 0,
    stockAmountText: '0.00',
    todaySalesText: '0.00',
    todayDocCount: 0,
    recentDocs: [],
    quickEntries: [
      { key: 'order', title: '快速开单', desc: '扫码 / 手输 · 离线可用', icon: '单' },
      { key: 'stock', title: '库存查询', desc: '批次结存与预警', icon: '库' },
      { key: 'reports', title: '经营报表', desc: '进销存与毛利', icon: '报' },
      { key: 'settings', title: '备份与设置', desc: '本地数据导入导出', icon: '设' },
    ],
  },

  onShow() {
    theme.applyTheme(this);
    this.refresh();
  },

  refresh() {
    const state = store.init();
    const stock = report.buildStockData(state, {});
    const today = report.localDateStr(new Date());
    const todayDocs = state.documents.filter((d) => d.date === today && d.status !== 'void');
    const todaySalesMilli = todayDocs
      .filter((d) => d.type === 'sales')
      .reduce((s, d) => s + d.totalAmountMilli, 0);
    const recentDocs = [...state.documents]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.no.localeCompare(a.no))
      .slice(0, 5)
      .map((d) => ({
        id: d.id,
        no: d.no,
        date: d.date,
        typeLabel: DOCUMENT_LABEL[d.type] || d.type,
        amountText: formatMilliYuan(d.totalAmountMilli),
        qtyText: formatMilliQty(d.totalQtyMilli),
        isVoid: d.status === 'void',
      }));
    this.setData({
      accountName: state.accountName,
      companyName: state.companyName,
      warehouseCount: state.warehouses.length,
      productCount: state.products.length,
      alarmCount: stock.totals.alarmCount,
      stockAmountText: stock.totals.totalAmountText,
      todaySalesText: formatMilliYuan(todaySalesMilli),
      todayDocCount: todayDocs.length,
      recentDocs,
    });
  },

  onQuickTap(event) {
    const key = event.currentTarget.dataset.key;
    const map = {
      order: '/pages/order/order',
      stock: '/pages/stock/stock',
      reports: '/pages/reports/reports',
      settings: '/pages/settings/settings',
    };
    wx.switchTab({ url: map[key] });
  },
});
