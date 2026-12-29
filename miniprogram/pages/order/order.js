const store = require('../../utils/store');
const { QUICK_DOC_TYPES, DOCUMENT_DIRECTION, DOCUMENT_LABEL } = require('../../utils/numbering');
const { formatMilliQty, formatMilliYuan, yuanToMilli, multiplyMilliYuan } = require('../../utils/money');
const { getAvailableQty } = require('../../utils/inventory');
const { localDateStr } = require('../../utils/stockReportData');
const theme = require('../../utils/theme');

const PRESET_KEY = 'erp_mp_order_preset';

Page({
  data: {
    theme: 'light',
    types: QUICK_DOC_TYPES,
    typeIndex: 0,
    currentType: 'sales',
    direction: 'out',
    needPartner: true,
    date: '',
    warehouseNames: [],
    warehouseIndex: 0,
    partnerNames: [],
    partnerIndex: 0,
    productNames: [],
    productIndex: 0,
    items: [],
    remark: '',
    totalQtyText: '0',
    totalAmountText: '0.00',
    recentDocs: [],
    presetHint: '',
  },

  onLoad() {
    this.setData({ date: localDateStr(new Date()) });
  },

  onShow() {
    theme.applyTheme(this);
    const state = store.init();
    this.applyPreset(state);
    this.rebuild(state);
  },

  applyPreset(state) {
    const preset = wx.getStorageSync(PRESET_KEY);
    if (!preset || typeof preset !== 'object') return;
    wx.removeStorageSync(PRESET_KEY);
    const typeIdx = QUICK_DOC_TYPES.findIndex((t) => t.type === preset.type);
    const patches = {};
    if (typeIdx >= 0) {
      const t = QUICK_DOC_TYPES[typeIdx];
      patches.typeIndex = typeIdx;
      patches.currentType = t.type;
      patches.direction = t.direction;
      patches.needPartner = t.partnerKind !== 'none';
    }
    if (preset.warehouseId) {
      const idx = state.warehouses.findIndex((w) => w.id === preset.warehouseId);
      if (idx >= 0) patches.warehouseIndex = idx;
    }
    if (preset.productId) {
      const p = state.products.find((x) => x.id === preset.productId);
      if (p) {
        const line = this.makeLine(p, state, patches.warehouseIndex != null ? patches.warehouseIndex : this.data.warehouseIndex, patches.direction || this.data.direction);
        patches.items = [line];
      }
    }
    patches.presetHint = '已带入补货商品，确认数量与单价后保存';
    this.setData(patches);
  },

  currentWarehouseId() {
    const state = this.data._state;
    const idx = this.data.warehouseIndex;
    return state && state.warehouses[idx] ? state.warehouses[idx].id : '';
  },

  rebuild(state) {
    this.data._state = state;
    const direction = this.data.direction;
    const needPartner = this.data.needPartner;
    const whIdx = Math.min(this.data.warehouseIndex, Math.max(0, state.warehouses.length - 1));
    const partners = needPartner
      ? state.partners.filter((p) => p.kind === (direction === 'in' ? 'supplier' : 'customer') && p.enabled !== false)
      : [];
    const products = state.products.filter((p) => p.disabled !== true);
    const recentDocs = [...state.documents]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.no.localeCompare(a.no))
      .slice(0, 5)
      .map((d) => ({
        id: d.id,
        no: d.no,
        date: d.date,
        typeLabel: DOCUMENT_LABEL[d.type] || d.type,
        amountText: formatMilliYuan(d.totalAmountMilli),
        isVoid: d.status === 'void',
      }));
    const items = this.data.items.map((line) => this.refreshLine(line, state, whIdx, direction));
    this.setData({
      warehouseNames: state.warehouses.map((w) => w.name),
      warehouseIndex: whIdx,
      partnerNames: partners.map((p) => p.name),
      partnerIndex: 0,
      productNames: products.map((p) => p.code + ' ' + p.name),
      items,
      recentDocs,
    }, () => this.recalc());
  },

  makeLine(product, state, whIdx, direction) {
    const wh = state.warehouses[whIdx];
    const available = wh ? getAvailableQty(state, wh.id, product.id) : 0;
    const priceMilli = direction === 'out' ? product.salePriceMilli : product.costPriceMilli;
    const priceText = formatMilliYuan(priceMilli);
    return {
      productId: product.id,
      productName: product.name,
      code: product.code,
      spec: product.spec || '',
      unit: product.unit || '件',
      availableText: formatMilliQty(available),
      qtyText: '1',
      priceText,
      amountText: formatMilliYuan(multiplyMilliYuan(priceMilli, 1000)),
    };
  },

  refreshLine(line, state, whIdx, direction) {
    const product = state.products.find((p) => p.id === line.productId);
    if (!product) return line;
    const wh = state.warehouses[whIdx];
    const available = wh ? getAvailableQty(state, wh.id, product.id) : 0;
    const qtyMilli = Math.round(Number(line.qtyText || 0) * 1000);
    const priceMilli = Math.round(Number(line.priceText || 0) * 10000);
    return { ...line, availableText: formatMilliQty(available), amountText: formatMilliYuan(multiplyMilliYuan(priceMilli, qtyMilli)) };
  },

  recalc() {
    const items = this.data.items.map((line) => {
      const qtyMilli = Math.round(Number(line.qtyText || 0) * 1000);
      const priceMilli = Math.round(Number(line.priceText || 0) * 10000);
      return { ...line, amountText: formatMilliYuan(multiplyMilliYuan(priceMilli, qtyMilli)) };
    });
    const totalQtyMilli = items.reduce((s, l) => s + Math.round(Number(l.qtyText || 0) * 1000), 0);
    const totalAmountMilli = items.reduce(
      (s, l) => s + multiplyMilliYuan(Math.round(Number(l.priceText || 0) * 10000), Math.round(Number(l.qtyText || 0) * 1000)), 0,
    );
    this.setData({
      items,
      totalQtyText: formatMilliQty(totalQtyMilli),
      totalAmountText: formatMilliYuan(totalAmountMilli),
    });
  },

  onTypeTap(event) {
    const idx = Number(event.currentTarget.dataset.index);
    const t = QUICK_DOC_TYPES[idx];
    this.setData({
      typeIndex: idx,
      currentType: t.type,
      direction: t.direction,
      needPartner: t.partnerKind !== 'none',
      presetHint: '',
    }, () => this.rebuild(this.data._state));
  },

  onDateChange(event) {
    this.setData({ date: event.detail.value });
  },

  onWarehouseChange(event) {
    this.setData({ warehouseIndex: Number(event.detail.value) }, () => this.rebuild(this.data._state));
  },

  onPartnerChange(event) {
    this.setData({ partnerIndex: Number(event.detail.value) });
  },

  onProductPick(event) {
    const idx = Number(event.detail.value);
    const state = this.data._state;
    const products = state.products.filter((p) => p.disabled !== true);
    const product = products[idx];
    if (!product) return;
    this.addProduct(product);
    this.setData({ productIndex: 0 });
  },

  scanCode() {
    const state = this.data._state;
    wx.scanCode({
      onlyFromCamera: false,
      scanType: ['barCode', 'qrCode'],
      success: (res) => {
        const code = (res.result || '').trim();
        const product = state.products.find((p) => p.barcode === code || p.code === code);
        if (product) {
          this.addProduct(product);
          wx.showToast({ title: '已添加：' + product.name, icon: 'none' });
        } else {
          wx.showToast({ title: '未找到条码：' + code, icon: 'none', duration: 2500 });
        }
      },
      fail: (err) => {
        if (err.errMsg && err.errMsg.indexOf('cancel') === -1) {
          wx.showToast({ title: '扫码失败，可手动选择商品', icon: 'none' });
        }
      },
    });
  },

  addProduct(product) {
    const state = this.data._state;
    const items = this.data.items.slice();
    const existing = items.find((l) => l.productId === product.id);
    if (existing) {
      existing.qtyText = String(Number(existing.qtyText || 0) + 1);
    } else {
      items.push(this.makeLine(product, state, this.data.warehouseIndex, this.data.direction));
    }
    this.setData({ items, presetHint: '' }, () => this.recalc());
  },

  onItemInput(event) {
    const index = Number(event.currentTarget.dataset.index);
    const field = event.currentTarget.dataset.field;
    const items = this.data.items.slice();
    if (!items[index]) return;
    items[index][field === 'qty' ? 'qtyText' : 'priceText'] = event.detail.value || '';
    this.setData({ items }, () => this.recalc());
  },

  onItemRemove(event) {
    const index = Number(event.currentTarget.dataset.index);
    const items = this.data.items.slice();
    items.splice(index, 1);
    this.setData({ items }, () => this.recalc());
  },

  onRemarkInput(event) {
    this.setData({ remark: event.detail.value });
  },

  submit() {
    const state = this.data._state;
    const partners = this.data.needPartner
      ? state.partners.filter((p) => p.kind === (this.data.direction === 'in' ? 'supplier' : 'customer') && p.enabled !== false)
      : [];
    const partner = partners[this.data.partnerIndex];
    const result = store.createDocument(state, {
      type: this.data.currentType,
      date: this.data.date,
      warehouseId: this.currentWarehouseId(),
      partnerId: partner ? partner.id : '',
      remark: this.data.remark,
      items: this.data.items.map((l) => ({
        productId: l.productId,
        qty: l.qtyText,
        price: l.priceText,
      })),
    });
    if (!result.ok) {
      wx.showToast({ title: result.error, icon: 'none', duration: 2500 });
      return;
    }
    const doc = result.doc;
    const lines = result.items.map((i) => i.productName + ' ×' + formatMilliQty(i.qtyMilli)).join('\n');
    const receipt = [
      '单号：' + doc.no,
      '类型：' + (DOCUMENT_LABEL[doc.type] || doc.type),
      '日期：' + doc.date,
      '合计：¥' + formatMilliYuan(doc.totalAmountMilli),
      lines,
    ].join('\n');
    this.setData({ items: [], remark: '', presetHint: '' }, () => this.recalc());
    this.rebuild(store.load());
    wx.showModal({
      title: '开单成功 · 小票预览',
      content: receipt,
      confirmText: '继续开单',
      cancelText: '关闭',
      success: () => {},
    });
  },

  onRecentTap(event) {
    const docId = event.currentTarget.dataset.id;
    const state = this.data._state;
    const doc = state.documents.find((d) => d.id === docId);
    if (!doc) return;
    const items = state.docItems.filter((i) => i.documentId === docId);
    const lines = items.map((i) => i.productName + ' ×' + formatMilliQty(i.qtyMilli) + ' ¥' + formatMilliYuan(i.amountMilli)).join('\n');
    wx.showModal({
      title: doc.no + (doc.status === 'void' ? '（已作废）' : ''),
      content: (DOCUMENT_LABEL[doc.type] || doc.type) + ' · ' + doc.date + '\n合计：¥' + formatMilliYuan(doc.totalAmountMilli) + '\n' + lines,
      confirmText: '作废单据',
      cancelText: '关闭',
      success: (res) => {
        if (!res.confirm) return;
        if (doc.status === 'void') {
          wx.showToast({ title: '单据已作废', icon: 'none' });
          return;
        }
        wx.showModal({
          title: '确认作废',
          content: '作废后库存按流水反向冲销，且仅当该批次无后续单据时允许。确认作废 ' + doc.no + '？',
          confirmColor: '#dc2626',
          success: (confirm) => {
            if (!confirm.confirm) return;
            const out = store.voidDocument(state, docId);
            wx.showToast({ title: out.ok ? '已作废' : out.error, icon: 'none', duration: 2500 });
            if (out.ok) this.rebuild(store.load());
          },
        });
      },
    });
  },
});
