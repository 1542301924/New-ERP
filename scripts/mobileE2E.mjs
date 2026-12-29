#!/usr/bin/env node
/**
 * P1 移动端浏览器版真实端到端实测（Chrome DevTools Protocol）。
 *
 * 以 390x844 移动视口 + 触摸模拟打开生产预览，验证：
 *   PWA 资源与 Service Worker 注册、移动布局无横向溢出、登录、
 *   移动开单（搜索选商品 → 保存单据 → 写入 IndexedDB）、打印降级、
 *   并输出两张移动视口截图。
 *
 * 用法：node scripts/mobileE2E.mjs  （需先启动 vite preview 4180）
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const ROOT = path.resolve(import.meta.dirname, '..');
const URL_BASE = process.env.MOBILE_E2E_URL || 'http://localhost:4180/';
const PORT = 9223;
// 每次使用独立临时 profile，避免历史 Service Worker 缓存影响实测结果
const PROFILE = process.env.MOBILE_E2E_PROFILE || fs.mkdtempSync(path.join(os.tmpdir(), 'erp-mobile-e2e-'));
const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startChrome() {
  fs.mkdirSync(PROFILE, { recursive: true });
  const child = spawn(CHROME, [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${PROFILE}`,
    '--headless=new', '--no-sandbox', '--disable-gpu',
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--window-size=390,844', URL_BASE,
  ], { stdio: 'ignore', detached: false });
  return child;
}

async function waitForDevTools() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const targets = await res.json();
      const page = targets.find((t) => t.type === 'page' && t.url.startsWith('http'));
      if (page?.webSocketDebuggerUrl) return page;
    } catch { /* 尚未就绪 */ }
    await sleep(250);
  }
  throw new Error('Chrome DevTools 未就绪');
}

function createCdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let seq = 0;
  const pending = new Map();
  const events = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(`${msg.error.code}: ${msg.error.message}`));
      else resolve(msg.result);
    } else if (msg.method) {
      events.push(msg);
    }
  };
  return {
    ready: new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; }),
    send(method, params = {}) {
      return new Promise((resolve, reject) => {
        const id = ++seq;
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      });
    },
    events,
    close: () => ws.close(),
  };
}

async function evalJs(cdp, expression) {
  const res = await cdp.send('Runtime.evaluate', {
    expression, returnByValue: true, awaitPromise: true,
  });
  if (res.exceptionDetails) {
    throw new Error(`JS 执行异常: ${res.exceptionDetails.text} ${res.exceptionDetails.exception?.description ?? ''}`);
  }
  return res.result?.value;
}

async function waitUntil(cdp, expression, label, timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      if (await evalJs(cdp, expression)) return;
    } catch { /* 页面正在切换 */ }
    await sleep(200);
  }
  throw new Error(`等待超时：${label}`);
}

const CHECKS = [];
function check(name, passed, detail = '') {
  CHECKS.push({ name, passed: !!passed, detail });
  console.log(`${passed ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
}

async function main() {
  let chrome;
  let cdp;
  try {
    chrome = startChrome();
    const target = await waitForDevTools();
    cdp = createCdp(target.webSocketDebuggerUrl);
    await cdp.ready;

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 390, height: 844, deviceScaleFactor: 2, mobile: true,
    });
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    // 模拟 iOS Safari（不支持 Web Bluetooth），用于验证蓝牙打印的降级分支
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `Object.defineProperty(navigator, 'bluetooth', { value: undefined, configurable: true });`,
    });
    await cdp.send('Page.navigate', { url: URL_BASE });
    await sleep(1200);

    // 1. PWA 资源与登录页
    const pwa = await evalJs(cdp, `({
      manifest: !!document.querySelector('link[rel="manifest"]'),
      viewportFit: document.querySelector('meta[name="viewport"]')?.content.includes('viewport-fit=cover'),
      secure: window.isSecureContext,
      swSupported: 'serviceWorker' in navigator,
    })`);
    check('PWA meta/manifest/安全上下文', pwa.manifest && pwa.viewportFit && pwa.secure && pwa.swSupported, JSON.stringify(pwa));

    const swReg = await evalJs(cdp, `navigator.serviceWorker.getRegistration().then(r => !!r).catch(() => false)`);
    check('Service Worker 已注册', swReg);

    await waitUntil(cdp, `!!Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === '登录')`, '登录页出现');

    // 2. 登录
    await evalJs(cdp, `(() => {
      const input = document.querySelector('input[type="password"]');
      if (!input) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, 'admin123');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    await sleep(150);
    await evalJs(cdp, `Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === '登录').click()`);
    await waitUntil(cdp, `document.body.innerText.includes('今天想管理什么？')`, '移动工作台出现');
    check('移动视口登录成功', true);

    // 3. 移动布局与无溢出
    const layout = await evalJs(cdp, `({
      width: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      hasBottomNav: ['工作台','开单','库存','报表','更多'].every(t =>
        Array.from(document.querySelectorAll('button')).some(b => b.textContent.trim() === t)),
      hasDesktopSidebar: !!document.querySelector('.hidden.md\\\\:block'),
      quickButton: !!Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('销售开单')),
    })`);
    check('移动底部 5 Tab 导航', layout.hasBottomNav, `innerWidth=${layout.width}`);
    check('无横向溢出', layout.scrollWidth <= layout.width + 1, `scrollWidth=${layout.scrollWidth}`);
    check('移动工作台高频入口', layout.quickButton);

    // 3b. 注入最小业务样本（期初批次 + 流水 + 一张已审核销售单），
    // 使独立 profile 下的库存与报表视图有真实数据可验证
    await evalJs(cdp, `(async () => {
      const req = indexedDB.open('ERPInventoryDB');
      const db = await new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
      const tx = db.transaction(['products','warehouses','stockBatches','stockFlows','documents','documentItems'], 'readwrite');
      const read = (t) => new Promise((res, rej) => { const r = tx.objectStore(t).getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      const [products, warehouses] = await Promise.all([read('products'), read('warehouses')]);
      const p0 = products[0];
      const alarm = products.find(p => p.minStockMilli > 0) || products[0];
      const w0 = warehouses[0];
      const w1 = warehouses[1] || w0;
      const ts = '2026-12-28T09:00:00.000Z';
      const put = (store, row) => tx.objectStore(store).put(row);
      put('stockBatches', {
        id: 'e2e-batch-1', accountId: p0.accountId, warehouseId: w0.id, productId: p0.id,
        batchNo: 'E2E-B001', inboundDate: '2026-12-28', qtyMilli: 2000,
        costPriceMilli: 100000, isOpening: false, createdAt: ts, updatedAt: ts,
      });
      put('stockBatches', {
        id: 'e2e-batch-2', accountId: alarm.accountId, warehouseId: w1.id, productId: alarm.id,
        batchNo: 'E2E-B002', inboundDate: '2026-12-28', qtyMilli: 3000,
        costPriceMilli: 70000, isOpening: false, createdAt: ts, updatedAt: ts,
      });
      put('stockFlows', {
        id: 'e2e-flow-1', accountId: p0.accountId, warehouseId: w0.id, productId: p0.id,
        batchNo: 'E2E-B001', batchId: 'e2e-batch-1', docType: 'purchase_in',
        docId: 'e2e-doc-purchase', docNo: 'CG2612280001', qtyDeltaMilli: 2000,
        amountDeltaMilli: 200000, costPriceMilli: 100000, prevCostPriceMilli: 0,
        isOpening: false, remark: '', createdAt: ts, updatedAt: ts,
      });
      put('stockFlows', {
        id: 'e2e-flow-2', accountId: alarm.accountId, warehouseId: w1.id, productId: alarm.id,
        batchNo: 'E2E-B002', batchId: 'e2e-batch-2', docType: 'purchase_in',
        docId: 'e2e-doc-purchase', docNo: 'CG2612280002', qtyDeltaMilli: 3000,
        amountDeltaMilli: 210000, costPriceMilli: 70000, prevCostPriceMilli: 0,
        isOpening: false, remark: '', createdAt: ts, updatedAt: ts,
      });
      put('documents', {
        id: 'e2e-doc-sales', accountId: p0.accountId, type: 'sales', no: 'XS2612280001',
        date: '2026-12-28', status: 'approved', warehouseId: w0.id, partnerId: '', departmentId: '',
        operatorName: '系统', auditorName: '系统', auditedAt: ts, receivedAmountMilli: 0,
        remark: '', isOpening: false, totalQtyMilli: 1000, totalAmountMilli: 150000,
        totalCostMilli: 100000, sourceDocId: '', returnedQtyMilli: 0,
        createdAt: ts, updatedAt: ts,
      });
      put('documentItems', {
        id: 'e2e-item-1', documentId: 'e2e-doc-sales', productId: p0.id, accountId: p0.accountId,
        productCode: p0.code, productName: p0.name, spec: p0.spec, unit: p0.unit,
        batchNo: 'E2E-B001', qtyMilli: 1000, priceMilli: 150000, amountMilli: 150000,
        costPriceMilli: 100000, isGift: false, isKitComponent: false, kitParentId: '',
        shelf: '', remark: '', createdAt: ts, updatedAt: ts,
      });
      await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
      db.close();
      return true;
    })()`);

    const homeShot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync(path.join(ROOT, 'mobile-home.png'), Buffer.from(homeShot.data, 'base64'));

    // 4. 进入移动开单页
    await evalJs(cdp, `Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('销售开单')).click()`);
    await waitUntil(cdp, `document.body.innerText.includes('摄像头扫码') && document.body.innerText.includes('拍照识别')`, '移动开单页');
    const orderUi = await evalJs(cdp, `({
      camera: document.body.innerText.includes('摄像头扫码'),
      photo: document.body.innerText.includes('拍照识别'),
      save: !!Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('保存单据')),
      print: !!Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('打印小票') || b.textContent.includes('蓝牙小票')),
      bottomNavHidden: !Array.from(document.querySelectorAll('button')).some(b => b.textContent.trim() === '工作台'),
      scrollWidth: document.documentElement.scrollWidth,
      width: window.innerWidth,
    })`);
    check('扫码/拍照/保存/打印入口齐全', orderUi.camera && orderUi.photo && orderUi.save && orderUi.print, JSON.stringify(orderUi));
    check('开单页隐藏底部导航避免结算栏重叠', orderUi.bottomNavHidden);
    check('开单页无横向溢出', orderUi.scrollWidth <= orderUi.width + 1, `scrollWidth=${orderUi.scrollWidth}`);

    // 5. 搜索并加入商品
    const searchOk = await evalJs(cdp, `(() => {
      const input = Array.from(document.querySelectorAll('input')).find(i => i.placeholder?.includes('条码 / 商品名搜索'));
      if (!input) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, '库存1');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    check('商品搜索框可用', searchOk);
    await sleep(300);
    const clicked = await evalJs(cdp, `(() => {
      const candidates = Array.from(document.querySelectorAll('div'))
        .filter(d => d.textContent.includes('库存1') && d.textContent.includes('20000001')
          && getComputedStyle(d).cursor === 'pointer')
        .sort((a, b) => a.textContent.length - b.textContent.length);
      const row = candidates[0];
      if (!row) return 'NO_ROW:' + Array.from(document.querySelectorAll('div')).filter(d => d.textContent.includes('库存1')).length;
      row.click();
      return 'CLICKED:' + row.textContent.slice(0, 60);
    })()`);
    if (process.env.MOBILE_E2E_DEBUG) console.log('  [debug]', clicked);
    await sleep(300);
    const hasLine = await evalJs(cdp, `document.body.innerText.includes('商品明细（1）')`);
    check('商品加入明细卡片', hasLine);

    // 6a. 未选客户时保存：应给出明确提示并自动展开单据信息
    await evalJs(cdp, `Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('保存单据')).click()`);
    await sleep(300);
    const validation = await evalJs(cdp, `({
      hint: document.body.innerText.includes('请选择客户'),
      expanded: document.body.innerText.includes('单据日期'),
    })`);
    check('缺必填客户时提示并自动展开单据信息', validation.hint && validation.expanded, JSON.stringify(validation));

    // 6b. 选择客户后保存并核对 IndexedDB
    await evalJs(cdp, `(() => {
      const selects = Array.from(document.querySelectorAll('[role="combobox"]'));
      const combo = selects.find(s => s.closest('.MuiFormControl-root')?.textContent.includes('客户')) || selects[1];
      // MUI Select 由 mousedown 打开菜单，单纯的 .click() 不会触发
      combo?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      combo?.click();
      return !!combo;
    })()`);
    await sleep(250);
    const opt = await evalJs(cdp, `(() => {
      const o = Array.from(document.querySelectorAll('li[role="option"]'))
        .find(x => x.getAttribute('data-value'));
      const t = o?.textContent ?? 'NO_OPTION';
      o?.click();
      return t;
    })()`);
    if (process.env.MOBILE_E2E_DEBUG) console.log('  [debug] 选中客户:', opt);
    await sleep(250);
    const comboText = await evalJs(cdp, `Array.from(document.querySelectorAll('[role="combobox"]')).map(s => s.textContent).join(' | ')`);
    if (process.env.MOBILE_E2E_DEBUG) console.log('  [debug] 下拉当前值:', comboText);
    await evalJs(cdp, `Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('保存单据')).click()`);
    await sleep(500);
    const alertText = await evalJs(cdp, `Array.from(document.querySelectorAll('[role="alert"]')).map(a => a.textContent).join(' | ')`);
    if (process.env.MOBILE_E2E_DEBUG) console.log('  [debug] 保存后提示:', alertText);
    await waitUntil(cdp, `document.body.innerText.includes('商品明细（0）')`, '保存后明细清空');
    const saved = await evalJs(cdp, `(async () => {
      const req = indexedDB.open('ERPInventoryDB');
      const db = await new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
      const tx = db.transaction('documents', 'readonly');
      const rows = await new Promise((res, rej) => {
        const r = tx.objectStore('documents').getAll();
        r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
      });
      db.close();
      return rows.filter(d => d.type === 'sales').map(d => ({ no: d.no, status: d.status }));
    })()`);
    check('离线开单写入本地库', Array.isArray(saved) && saved.some((d) => /^XS\d{10}$/.test(d.no)),
      JSON.stringify(saved?.slice(-2)));

    const orderShot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync(path.join(ROOT, 'mobile-order.png'), Buffer.from(orderShot.data, 'base64'));

    // 7. 打印降级（无 Web Bluetooth 时打开打印预览）
    const printBtnState = await evalJs(cdp, `(() => {
      const b = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('打印小票') || b.textContent.includes('蓝牙小票'));
      if (!b) return 'NO_BUTTON';
      if (b.disabled) return 'DISABLED';
      b.click();
      return 'CLICKED:' + b.textContent.trim();
    })()`);
    if (process.env.MOBILE_E2E_DEBUG) console.log('  [debug] 打印按钮:', printBtnState);
    await sleep(1200);
    if (process.env.MOBILE_E2E_DEBUG) {
      const afterPrint = await evalJs(cdp, `Array.from(document.querySelectorAll('[role="alert"]')).map(a => a.textContent).join(' | ')`);
      console.log('  [debug] 打印提示:', afterPrint);
    }
    const printFallback = await evalJs(cdp, `({
      dialog: !!document.querySelector('[role="dialog"]'),
      text: document.body.innerText.includes('打印预览') || document.body.innerText.includes('导出'),
    })`);
    check('无蓝牙时降级为打印预览', printFallback.dialog && printFallback.text, JSON.stringify(printFallback));

    // 8. 移动端专用库存视图
    const closeResult = await evalJs(cdp, `(() => {
      const close = document.querySelector('[role="dialog"] .MuiDialogTitle-root button')
        || Array.from(document.querySelectorAll('[role="dialog"] button'))
          .find(b => b.textContent.includes('关闭'));
      if (close) { close.click(); return 'CLOSED'; }
      return 'NO_DIALOG';
    })()`);
    await sleep(300);
    // 开单页隐藏底部导航，先点顶部「返回」回到工作台
    await evalJs(cdp, `document.querySelector('button[aria-label="返回"]')?.click()`);
    await waitUntil(cdp, `Array.from(document.querySelectorAll('button')).some(b => b.textContent.trim() === '库存')`, '底部导航恢复');
    const navResult = await evalJs(cdp, `(() => {
      const b = Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === '库存');
      if (!b) return 'NO_NAV';
      b.click();
      return 'CLICKED';
    })()`);
    if (process.env.MOBILE_E2E_DEBUG) console.log('  [debug] 关闭预览/库存导航:', closeResult, navResult);
    await sleep(400);
    if (process.env.MOBILE_E2E_DEBUG) {
      console.log('  [debug] 点击库存后页面:', (await evalJs(cdp, `document.body.innerText.slice(0, 400)`)).replace(/\n+/g, ' | '));
    }
    await waitUntil(cdp, `!!document.querySelector('[data-testid="mobile-stock-cards"]')`, '移动端库存视图');
    const stockUi = await evalJs(cdp, `({
      cards: document.querySelectorAll('[data-testid="mobile-stock-cards"] > div').length,
      hasSearch: !!document.querySelector('input[placeholder*="搜索商品名"]'),
      hasKpi: document.body.innerText.includes('商品种类') && document.body.innerText.includes('库存预警'),
      hasTable: !!document.querySelector('table'),
      scrollWidth: document.documentElement.scrollWidth,
      width: window.innerWidth,
    })`);
    check('移动库存卡片化且无宽表格', stockUi.hasSearch && stockUi.hasKpi && !stockUi.hasTable && stockUi.cards > 0, JSON.stringify(stockUi));
    check('移动库存页无横向溢出', stockUi.scrollWidth <= stockUi.width + 1, `scrollWidth=${stockUi.scrollWidth}`);

    if (stockUi.cards > 0) {
      await evalJs(cdp, `document.querySelector('[data-testid="mobile-stock-cards"] > div')?.click()`);
      await sleep(200);
      const expanded = await evalJs(cdp, `document.body.innerText.includes('入库 20') || document.body.innerText.includes('成本 ¥') || document.body.innerText.includes('最低库存')`);
      check('库存卡片可展开批次明细', expanded);
    }
    await evalJs(cdp, `Array.from(document.querySelectorAll('[role="tab"]')).find(t => t.textContent.includes('预警'))?.click()`);
    await waitUntil(cdp, `!!document.querySelector('[data-testid="mobile-stock-alarms"]')`, '库存预警分段');
    const alarmUi = await evalJs(cdp, `({
      body: document.body.innerText.includes('待补货商品') || document.body.innerText.includes('库存充足'),
      scrollWidth: document.documentElement.scrollWidth,
      width: window.innerWidth,
    })`);
    check('库存预警分段可用且无溢出', alarmUi.body && alarmUi.scrollWidth <= alarmUi.width + 1, JSON.stringify(alarmUi));

    await evalJs(cdp, `Array.from(document.querySelectorAll('[role="tab"]')).find(t => t.textContent.includes('流水'))?.click()`);
    await waitUntil(cdp, `!!document.querySelector('[data-testid="mobile-stock-flows"]')`, '出入库流水分段');
    const flowUi = await evalJs(cdp, `({
      hasFlow: document.body.innerText.includes('暂无出入库流水') || !!document.querySelector('[data-testid="mobile-stock-flows"] > div'),
      scrollWidth: document.documentElement.scrollWidth,
      width: window.innerWidth,
    })`);
    check('出入库流水分段可用且无溢出', flowUi.hasFlow && flowUi.scrollWidth <= flowUi.width + 1, JSON.stringify(flowUi));

    await evalJs(cdp, `Array.from(document.querySelectorAll('[role="tab"]')).find(t => t.textContent.includes('结存'))?.click()`);
    await sleep(200);
    const stockShot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync(path.join(ROOT, 'mobile-stock.png'), Buffer.from(stockShot.data, 'base64'));

    // 9. 移动端专用报表视图
    await evalJs(cdp, `Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === '报表')?.click()`);
    await waitUntil(cdp, `document.querySelectorAll('[data-testid="mobile-report-summary"] > div').length >= 2`, '移动端报表视图与汇总卡片');
    const reportUi = await evalJs(cdp, `({
      ranges: ['全部','今日','近7天','本月'].every(t =>
        Array.from(document.querySelectorAll('button, [role="button"]')).some(b => b.textContent.trim() === t)),
      kpi: ['销售金额（元）','发货成本（元）','销售毛利（元）','综合毛利率'].every(t => document.body.innerText.includes(t)),
      rows: document.querySelectorAll('[data-testid="mobile-report-summary"] > div').length,
      hasTable: !!document.querySelector('table'),
      scrollWidth: document.documentElement.scrollWidth,
      width: window.innerWidth,
    })`);
    check('移动报表 KPI/区间齐全且无宽表格', reportUi.ranges && reportUi.kpi && !reportUi.hasTable && reportUi.rows > 0, JSON.stringify(reportUi));
    check('移动报表页无横向溢出', reportUi.scrollWidth <= reportUi.width + 1, `scrollWidth=${reportUi.scrollWidth}`);

    await evalJs(cdp, `Array.from(document.querySelectorAll('button, [role="button"]')).find(b => b.textContent.trim() === '今日')?.click()`);
    await sleep(200);
    await evalJs(cdp, `Array.from(document.querySelectorAll('[role="tab"]')).find(t => t.textContent.includes('发货成本'))?.click()`);
    await waitUntil(cdp, `!!document.querySelector('[data-testid="mobile-report-cost"]')`, '发货成本分段');
    await evalJs(cdp, `Array.from(document.querySelectorAll('[role="tab"]')).find(t => t.textContent.includes('销售毛利'))?.click()`);
    await waitUntil(cdp, `!!document.querySelector('[data-testid="mobile-report-sales"]')`, '销售毛利分段');
    check('报表三分段与日期区间可切换', true);

    await evalJs(cdp, `Array.from(document.querySelectorAll('button, [role="button"]')).find(b => b.textContent.trim() === '全部')?.click()`);
    await evalJs(cdp, `Array.from(document.querySelectorAll('[role="tab"]')).find(t => t.textContent.includes('进销存汇总'))?.click()`);
    await sleep(250);
    const reportKpi = await evalJs(cdp, `({
      text: document.body.innerText,
      scrollWidth: document.documentElement.scrollWidth,
      width: window.innerWidth,
    })`);
    check('全部区间报表数值与汇总正确',
      reportKpi.text.includes('15.00') && reportKpi.text.includes('10.00') && reportKpi.text.includes('5.00')
      && reportKpi.text.includes('33.3%') && reportKpi.scrollWidth <= reportKpi.width + 1,
      `scrollWidth=${reportKpi.scrollWidth}`);
    const reportShot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync(path.join(ROOT, 'mobile-report.png'), Buffer.from(reportShot.data, 'base64'));

    const failed = CHECKS.filter((c) => !c.passed);
    console.log(`\n=== P1 移动视口实测：${CHECKS.length - failed.length}/${CHECKS.length} 通过 ===`);
    if (failed.length) process.exitCode = 1;
  } finally {
    cdp?.close();
    if (chrome) {
      try { process.kill(chrome.pid); } catch { /* 已退出 */ }
    }
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
