/**
 * 小程序本地数据层：wx.setStorageSync 持久化，数据口径与桌面端一致。
 * 纯逻辑可注入 storage，便于 Node 单元测试。
 */
const { yuanToMilli, qtyToMilli, multiplyMilliYuan } = require('./money');
const { DOCUMENT_DIRECTION, DOCUMENT_PREFIX, nextDocumentNo } = require('./numbering');
const { postInbound, postOutbound, reverseDocumentStock } = require('./inventory');
const { localDateStr } = require('./stockReportData');

const STORAGE_KEY = 'erp_mp_state_v1';
const STATE_VERSION = 1;
const DEFAULT_ACCOUNT_ID = 'acc_default';

function seedId(kind, key) {
  return 'seed_' + kind + '_' + key;
}

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(key) { return map.has(key) ? map.get(key) : ''; },
    setItem(key, value) { map.set(key, value); },
    removeItem(key) { map.delete(key); },
  };
}

function getWxStorage() {
  if (typeof wx === 'undefined' || !wx.getStorageSync) return createMemoryStorage();
  return {
    getItem(key) { return wx.getStorageSync(key) || ''; },
    setItem(key, value) { wx.setStorageSync(key, value); },
    removeItem(key) { wx.removeStorageSync(key); },
  };
}

function createInitialState() {
  const now = new Date().toISOString();
  return {
    version: STATE_VERSION,
    accountId: DEFAULT_ACCOUNT_ID,
    accountName: '系统默认账套',
    companyName: '请在此填写公司抬头',
    warehouses: [
      { id: seedId('wh', 'WH01'), code: 'WH01', name: '主仓库', enabled: true },
      { id: seedId('wh', 'WH02'), code: 'WH02', name: '成品仓库', enabled: true },
    ],
    partners: [
      { id: seedId('partner', 'customer_default'), kind: 'customer', name: '普通客户', enabled: true },
      { id: seedId('partner', 'supplier_default'), kind: 'supplier', name: '默认供应商', enabled: true },
    ],
    products: [
      {
        id: seedId('prod', '20000001'), code: '20000001', name: '库存1', spec: '', unit: '套',
        barcode: '', minStockMilli: 0, costPriceMilli: 0, salePriceMilli: 0,
        costMethod: 'weighted_average', disabled: false,
      },
      {
        id: seedId('prod', '20000002'), code: '20000002', name: '乌线270g/60', spec: '270g/60', unit: '粒',
        barcode: '', minStockMilli: qtyToMilli(10), costPriceMilli: yuanToMilli(7),
        salePriceMilli: yuanToMilli(7), costMethod: 'weighted_average', disabled: false,
      },
    ],
    batches: [],
    flows: [],
    documents: [],
    docItems: [],
    sequences: {},
    createdAt: now,
    updatedAt: now,
  };
}

function validateState(state) {
  if (!state || typeof state !== 'object') return '备份文件格式不正确';
  if (state.version !== STATE_VERSION) return '备份版本不兼容';
  const required = ['warehouses', 'partners', 'products', 'batches', 'flows', 'documents', 'docItems', 'sequences'];
  for (const key of required) {
    if (!Array.isArray(state[key]) && (key !== 'sequences' || !state[key] || typeof state[key] !== 'object')) {
      return '备份缺少必要数据：' + key;
    }
  }
  if (!state.accountId) return '备份缺少账套标识';
  return '';
}

function makeIdFactory(state) {
  return function nextId(kind) {
    const key = 'id:' + kind;
    const n = (state.sequences[key] || 0) + 1;
    state.sequences[key] = n;
    return kind + '_' + n;
  };
}

function createStore(storage = getWxStorage(), key = STORAGE_KEY) {
  function load() {
    const raw = storage.getItem(key);
    if (!raw) return null;
    try {
      const state = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return validateState(state) ? null : state;
    } catch (_) {
      return null;
    }
  }

  function save(state) {
    state.updatedAt = new Date().toISOString();
    storage.setItem(key, JSON.stringify(state));
    return state;
  }

  function init() {
    let state = load();
    if (!state) {
      state = createInitialState();
      save(state);
    }
    return state;
  }

  function reset() {
    const state = createInitialState();
    save(state);
    return state;
  }

  function exportBackup() {
    const state = load() || createInitialState();
    return JSON.stringify(state);
  }

  function importBackup(json) {
    let parsed;
    try {
      parsed = typeof json === 'string' ? JSON.parse(json) : json;
    } catch (_) {
      return { ok: false, error: '备份文件不是有效 JSON' };
    }
    const err = validateState(parsed);
    if (err) return { ok: false, error: err };
    save(parsed);
    return { ok: true, state: parsed };
  }

  /** 创建并过账单据：校验必填、生成冻结格式单号、结转成本与库存流水 */
  function createDocument(state, input) {
    const type = input.type;
    const direction = DOCUMENT_DIRECTION[type];
    if (!direction || direction === 'none') return { ok: false, error: '不支持的单据类型' };
    const date = input.date || localDateStr(new Date());
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: '单据日期格式应为 YYYY-MM-DD' };
    const warehouse = state.warehouses.find((w) => w.id === input.warehouseId && w.enabled !== false);
    if (!warehouse) return { ok: false, error: '请选择仓库' };
    const items = Array.isArray(input.items) ? input.items : [];
    if (items.length === 0) return { ok: false, error: '请至少添加一条商品明细' };
    const needPartner = type === 'sales' || type === 'purchase_in' || type === 'purchase_return' || type === 'customer_return';
    const partner = state.partners.find((p) => p.id === input.partnerId && p.enabled !== false);
    if (needPartner && !partner) return { ok: false, error: '请选择往来单位' };

    // 在草稿副本上过账：任一行失败（如库存不足）都不会污染已加载状态
    const draft = JSON.parse(JSON.stringify(state));
    const nextId = makeIdFactory(draft);
    const now = new Date().toISOString();
    const docId = nextId('doc');
    let docNo;
    try {
      docNo = nextDocumentNo(draft, type, date);
    } catch (e) {
      return { ok: false, error: e.message };
    }

    const docItems = [];
    let totalQtyMilli = 0;
    let totalAmountMilli = 0;
    let totalCostMilli = 0;

    try {
      for (const line of items) {
        const product = draft.products.find((p) => p.id === line.productId && p.disabled !== true);
        if (!product) throw new Error('存在无效商品');
        const qtyMilli = qtyToMilli(line.qty);
        if (qtyMilli <= 0) throw new Error('商品「' + product.name + '」数量必须大于 0');
        const priceMilli = yuanToMilli(line.price == null
          ? (direction === 'out' ? product.salePriceMilli / 10000 : product.costPriceMilli / 10000)
          : line.price);
        if (priceMilli < 0) throw new Error('商品「' + product.name + '」单价不能为负');
        const isGift = Boolean(line.isGift);

        let costPriceMilli = 0;
        if (direction === 'in') {
          const result = postInbound(draft, {
            nextId, now,
            warehouseId: warehouse.id,
            productId: product.id,
            batchNo: line.batchNo || '',
            qtyMilli,
            priceMilli,
            date,
            method: product.costMethod || 'weighted_average',
            docType: type,
            docId,
            docNo,
            remark: input.remark || '',
          });
          costPriceMilli = result.costPriceMilli;
          totalCostMilli += multiplyMilliYuan(priceMilli, qtyMilli);
        } else {
          const result = postOutbound(draft, {
            nextId, now,
            warehouseId: warehouse.id,
            productId: product.id,
            batchNo: line.batchNo || '',
            qtyMilli,
            method: product.costMethod || 'weighted_average',
            docType: type,
            docId,
            docNo,
            remark: input.remark || '',
          });
          costPriceMilli = Math.round((result.costAmountMilli * 1000) / qtyMilli);
          totalCostMilli += result.costAmountMilli;
        }
        const amountMilli = direction === 'out' && isGift ? 0 : multiplyMilliYuan(priceMilli, qtyMilli);
        totalQtyMilli += qtyMilli;
        totalAmountMilli += amountMilli;
        docItems.push({
          id: nextId('item'),
          documentId: docId,
          productId: product.id,
          productCode: product.code,
          productName: product.name,
          spec: product.spec,
          unit: product.unit,
          batchNo: line.batchNo || '',
          qtyMilli,
          priceMilli: direction === 'out' && isGift ? 0 : priceMilli,
          amountMilli,
          costPriceMilli,
          isGift,
        });
      }
    } catch (e) {
      return { ok: false, error: e.message };
    }

    const doc = {
      id: docId,
      type,
      no: docNo,
      date,
      status: 'approved',
      warehouseId: warehouse.id,
      partnerId: needPartner ? partner.id : '',
      totalQtyMilli,
      totalAmountMilli,
      totalCostMilli,
      remark: input.remark || '',
      createdAt: now,
    };
    draft.documents.push(doc);
    draft.docItems.push(...docItems);
    Object.assign(state, draft);
    save(state);
    return { ok: true, doc, items: docItems };
  }

  /** 作废单据：仅当批次最后一条流水属于本单据时才可冲销 */
  function voidDocument(state, docId) {
    const doc = state.documents.find((d) => d.id === docId);
    if (!doc) return { ok: false, error: '单据不存在' };
    if (doc.status === 'void') return { ok: false, error: '单据已作废' };
    const draft = JSON.parse(JSON.stringify(state));
    const nextId = makeIdFactory(draft);
    const now = new Date().toISOString();
    try {
      reverseDocumentStock(draft, docId, nextId, now);
    } catch (e) {
      return { ok: false, error: e.message };
    }
    const target = draft.documents.find((d) => d.id === docId);
    if (target) target.status = 'void';
    Object.assign(state, draft);
    save(state);
    return { ok: true, doc: target };
  }

  return {
    STORAGE_KEY,
    createMemoryStorage,
    createInitialState,
    load,
    save,
    init,
    reset,
    exportBackup,
    importBackup,
    createDocument,
    voidDocument,
    makeIdFactory,
  };
}

module.exports = {
  STORAGE_KEY,
  STATE_VERSION,
  DEFAULT_ACCOUNT_ID,
  seedId,
  createMemoryStorage,
  getWxStorage,
  createInitialState,
  validateState,
  createStore,
  DOCUMENT_PREFIX,
};
