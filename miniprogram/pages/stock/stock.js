const store = require('../../utils/store');
const report = require('../../utils/stockReportData');
const theme = require('../../utils/theme');

const PRESET_KEY = 'erp_mp_order_preset';

Page({
  data: {
    theme: 'light',
    keyword: '',
    warehouseNames: [],
    warehouseIndex: 0,
    currentWarehouseId: '',
    tabs: [
      { key: 'stock', label: '结存' },
      { key: 'alarm', label: '预警' },
      { key: 'flow', label: '流水' },
    ],
    activeTab: 'stock',
    cards: [],
    alarms: [],
    flows: [],
    totals: {},
  },

  onShow() {
    theme.applyTheme(this);
    this.rebuild();
  },

  rebuild() {
    const state = store.init();
    const whIdx = Math.min(this.data.warehouseIndex, Math.max(0, state.warehouses.length - 1));
    const warehouseId = state.warehouses[whIdx] ? state.warehouses[whIdx].id : '';
    // 仓库筛选：第 0 项「全部仓库」不限制
    const data = report.buildStockData(state, {
      keyword: this.data.keyword,
      warehouseId: whIdx === 0 ? '' : warehouseId,
    });
    const keyword = this.data.keyword;
    const cards = data.cards.map((c) => ({ ...c, expanded: false }));
    const alarms = data.alarms.map((c) => ({ ...c, expanded: false }));
    this.setData({
      warehouseNames: ['全部仓库'].concat(state.warehouses.map((w) => w.name)),
      warehouseIndex: whIdx,
      currentWarehouseId: warehouseId,
      cards,
      alarms,
      flows: data.flows,
      totals: data.totals,
      keyword,
    });
  },

  onKeywordInput(event) {
    this.setData({ keyword: event.detail.value }, () => this.rebuild());
  },

  onWarehouseChange(event) {
    this.setData({ warehouseIndex: Number(event.detail.value) }, () => this.rebuild());
  },

  onTabTap(event) {
    this.setData({ activeTab: event.currentTarget.dataset.tab });
  },

  onToggleBatch(event) {
    const key = event.currentTarget.dataset.group === 'alarm' ? 'alarms' : 'cards';
    const index = Number(event.currentTarget.dataset.index);
    const list = this.data[key].slice();
    if (!list[index]) return;
    list[index].expanded = !list[index].expanded;
    this.setData({ [key]: list });
  },

  onReplenish(event) {
    const index = Number(event.currentTarget.dataset.index);
    const card = this.data.alarms[index];
    if (!card) return;
    wx.setStorageSync(PRESET_KEY, {
      type: 'purchase_in',
      warehouseId: this.data.currentWarehouseId,
      productId: card.productId,
    });
    wx.switchTab({ url: '/pages/order/order' });
  },
});
