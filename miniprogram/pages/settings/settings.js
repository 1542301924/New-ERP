const store = require('../../utils/store');
const { localDateStr } = require('../../utils/stockReportData');
const theme = require('../../utils/theme');

Page({
  data: {
    theme: 'light',
    accountName: '系统默认账套',
    companyName: '',
    warehouseCount: 0,
    partnerCount: 0,
    productCount: 0,
    documentCount: 0,
    flowCount: 0,
    storageSizeText: '0 KB',
  },

  onShow() {
    theme.applyTheme(this);
    this.rebuild();
  },

  onToggleTheme() {
    const next = theme.getTheme() === 'light' ? 'dark' : 'light';
    theme.setTheme(next);
    this.setData({ theme: next });
    wx.showToast({ title: next === 'dark' ? '已切换深色' : '已切换浅色', icon: 'none' });
  },

  rebuild() {
    const state = store.init();
    this.setData({
      accountName: state.accountName,
      companyName: state.companyName,
      warehouseCount: state.warehouses.length,
      partnerCount: state.partners.length,
      productCount: state.products.length,
      documentCount: state.documents.length,
      flowCount: state.flows.length,
      storageSizeText: Math.max(1, Math.round(store.exportBackup().length / 1024)) + ' KB',
    });
  },

  onCompanyInput(event) {
    this.setData({ companyName: event.detail.value });
  },

  saveCompany() {
    const state = store.init();
    state.companyName = this.data.companyName.trim();
    store.save(state);
    wx.showToast({ title: '已保存' });
  },

  exportFile() {
    const data = store.exportBackup();
    const date = localDateStr(new Date());
    const fileName = '佳顺进销存备份-' + date + '.json';
    const filePath = wx.env.USER_DATA_PATH + '/jiashun-erp-backup-' + date + '.json';
    const fs = wx.getFileSystemManager();
    fs.writeFile({
      filePath,
      data,
      encoding: 'utf8',
      success: () => {
        wx.shareFileMessage({
          filePath,
          fileName,
          fail: () => {
            wx.setClipboardData({
              data,
              success: () => wx.showModal({
                title: '已复制备份文本',
                content: '当前环境不支持转发文件，备份 JSON 已复制到剪贴板，请粘贴保存到备忘录或微信收藏。',
                showCancel: false,
              }),
            });
          },
        });
      },
      fail: () => wx.showToast({ title: '备份写入失败', icon: 'none' }),
    });
  },

  copyBackup() {
    wx.setClipboardData({
      data: store.exportBackup(),
      success: () => wx.showToast({ title: '备份文本已复制' }),
    });
  },

  importBackup() {
    wx.chooseMessageFile({
      count: 1,
      type: 'file',
      extension: ['json'],
      success: (res) => {
        const file = res.tempFiles[0];
        if (!file) return;
        wx.getFileSystemManager().readFile({
          filePath: file.path,
          encoding: 'utf8',
          success: (read) => {
            wx.showModal({
              title: '确认还原备份',
              content: '将用「' + file.name + '」覆盖当前小程序全部本地业务数据，确认继续？',
              confirmColor: '#dc2626',
              success: (confirm) => {
                if (!confirm.confirm) return;
                const result = store.importBackup(read.data);
                wx.showToast({ title: result.ok ? '还原成功' : result.error, icon: 'none', duration: 2500 });
                if (result.ok) this.rebuild();
              },
            });
          },
          fail: () => wx.showToast({ title: '读取备份失败', icon: 'none' }),
        });
      },
    });
  },

  loadDemo() {
    wx.showModal({
      title: '载入演示数据',
      content: '将追加一笔采购入库（20 件 @7 元）与一笔销售出库（15 件 @10 元），便于体验库存与报表。确认继续？',
      success: (res) => {
        if (!res.confirm) return;
        const state = store.init();
        const wh = state.warehouses[0].id;
        const prod = state.products[1].id;
        const supplier = state.partners.find((p) => p.kind === 'supplier');
        const customer = state.partners.find((p) => p.kind === 'customer');
        const today = localDateStr(new Date());
        const r1 = store.createDocument(state, {
          type: 'purchase_in', date: today, warehouseId: wh,
          partnerId: supplier ? supplier.id : '', remark: '演示采购入库',
          items: [{ productId: prod, qty: 20, price: 7 }],
        });
        const r2 = store.createDocument(state, {
          type: 'sales', date: today, warehouseId: wh,
          partnerId: customer ? customer.id : '', remark: '演示销售出库',
          items: [{ productId: prod, qty: 15, price: 10 }],
        });
        wx.showToast({
          title: r1.ok && r2.ok ? '演示数据已载入' : (r1.ok ? r2.error : r1.error),
          icon: 'none',
          duration: 2500,
        });
        this.rebuild();
      },
    });
  },

  resetAll() {
    wx.showModal({
      title: '清空本地数据',
      content: '将清空本小程序全部单据、库存流水与自定义抬头，恢复初始基础资料。此操作不可撤销，建议先导出备份。确认清空？',
      confirmColor: '#dc2626',
      success: (res) => {
        if (!res.confirm) return;
        store.reset();
        this.rebuild();
        wx.showToast({ title: '已清空并重置' });
      },
    });
  },
});
