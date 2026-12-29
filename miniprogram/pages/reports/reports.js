const store = require('../../utils/store');
const report = require('../../utils/stockReportData');
const theme = require('../../utils/theme');

Page({
  data: {
    theme: 'light',
    ranges: report.REPORT_RANGES,
    range: 'all',
    tabs: [
      { key: 'summary', label: '进销存汇总' },
      { key: 'cost', label: '发货成本' },
      { key: 'gross', label: '销售毛利' },
    ],
    activeTab: 'summary',
    keyword: '',
    totals: {},
    summaryRows: [],
    costCards: [],
    salesCards: [],
  },

  onShow() {
    theme.applyTheme(this);
    this.rebuild();
  },

  rebuild() {
    const state = store.init();
    const data = report.buildReportData(state, this.data.range, new Date());
    const kw = this.data.keyword.trim().toLowerCase();
    const match = (text) => !kw || String(text || '').toLowerCase().includes(kw);
    this.setData({
      totals: data.totals,
      summaryRows: data.summaryRows.filter((r) => match(r.name) || match(r.code)),
      costCards: data.costCards.filter((c) => match(c.no) || match(c.typeLabel)),
      salesCards: data.salesCards.filter((c) => match(c.no)),
    });
  },

  onRangeTap(event) {
    this.setData({ range: event.currentTarget.dataset.range }, () => this.rebuild());
  },

  onTabTap(event) {
    this.setData({ activeTab: event.currentTarget.dataset.tab });
  },

  onKeywordInput(event) {
    this.setData({ keyword: event.detail.value }, () => this.rebuild());
  },
});
