const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));

function collect(dir) {
  const result = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = path.relative(ROOT, path.join(dir, entry.name));
    if (entry.isDirectory()) result.push(...collect(path.join(dir, entry.name)));
    else result.push(rel.split(path.sep).join('/'));
  }
  return result;
}

const allFiles = collect(ROOT).filter((f) => !f.startsWith('node_modules/'));

test('所有 JSON 严格可解析且无尾逗号/注释', () => {
  const jsons = allFiles.filter((f) => f.endsWith('.json') && !f.includes('node_modules'));
  assert.ok(jsons.length >= 8, '应包含模板与页面配置文件');
  for (const f of jsons) {
    assert.doesNotThrow(() => JSON.parse(read(f)), 'JSON 解析失败：' + f);
  }
});

test('app.json / project.config.json 符合原生工程约束', () => {
  const app = JSON.parse(read('app.json'));
  const proj = JSON.parse(read('project.config.json'));
  assert.ok(app.pages.length > 0);
  assert.equal(app.lazyCodeLoading, 'requiredComponents');
  assert.equal(proj.miniprogramRoot, './');
  assert.equal('libVersion' in proj, false, '不得写 libVersion');
  assert.equal(app.tabBar.list.length, 5);
  for (const item of app.tabBar.list) {
    assert.ok(app.pages.includes(item.pagePath), 'tabBar 页面未声明：' + item.pagePath);
    assert.ok(exists(item.iconPath), '图标不存在：' + item.iconPath);
    assert.ok(exists(item.selectedIconPath), '选中图标不存在：' + item.selectedIconPath);
  }
});

test('每个声明页面四件套齐全且 JS 语法正确', () => {
  const app = JSON.parse(read('app.json'));
  for (const page of app.pages) {
    for (const ext of ['.wxml', '.wxss', '.js', '.json']) {
      assert.ok(exists(page + ext), '缺少页面文件：' + page + ext);
    }
  }
  for (const f of allFiles.filter((x) => x.endsWith('.js'))) {
    assert.doesNotThrow(
      () => execFileSync(process.execPath, ['--check', path.join(ROOT, f)], { stdio: 'pipe' }),
      'JS 语法错误：' + f,
    );
  }
});

test('WXML / WXSS 不使用浏览器 API 或不支持的表达式', () => {
  const forbidden = ['?.', '??', '=>', 'document.', 'window.', 'localStorage', 'fetch('];
  for (const f of allFiles.filter((x) => x.endsWith('.wxml'))) {
    const text = read(f);
    for (const token of forbidden) {
      assert.equal(text.includes(token), false, f + ' 含不支持的写法：' + token);
    }
  }
  for (const f of allFiles.filter((x) => x.endsWith('.wxss'))) {
    assert.equal(/background-image\s*:\s*url\(/i.test(read(f)), false, f + ' 不应以 WXSS 引用本地图片');
  }
});

test('基础访问统计入口已按规范接入', () => {
  const appjs = read('app.js');
  assert.ok(appjs.includes('@tencent-ai/workbuddy-analytics'));
  assert.ok(appjs.includes("'__WORKBUDDY_APPLICATION_ID__'"));
  assert.ok(appjs.indexOf('init(') < appjs.indexOf('App('));
  assert.ok(exists('node_modules/@tencent-ai/workbuddy-analytics'));
});

test('视觉语言与桌面端 CHAT_TOKENS 一致（ChatGPT 式克制中性色阶）', () => {
  const wxss = read('app.wxss');
  const { CHAT_TOKENS } = require('../utils/theme');
  for (const mode of ['light', 'dark']) {
    const t = CHAT_TOKENS[mode];
    for (const key of ['bg', 'sidebar', 'hover', 'border', 'ink', 'muted', 'accent']) {
      assert.ok(wxss.includes(t[key]), mode + '.' + key + ' 令牌未同步：' + t[key]);
    }
  }
  const forbidden = ['#2563eb', '#1d4ed8', '#eff6ff', '#dbeafe', 'linear-gradient', 'box-shadow'];
  for (const f of allFiles.filter((x) => x.endsWith('.wxss') || x.endsWith('.wxml') || x.endsWith('.json'))) {
    const text = read(f);
    for (const token of forbidden) {
      assert.equal(text.toLowerCase().includes(token), false, f + ' 残留高饱和色/渐变/阴影：' + token);
    }
  }
  const app = JSON.parse(read('app.json'));
  assert.equal(app.tabBar.color, '#707070');
  assert.equal(app.tabBar.selectedColor, '#0d0d0d');
  for (const page of app.pages) {
    assert.ok(read(page + '.wxml').includes('class="page theme-{{theme}}"'), page + ' 未接入明暗主题');
  }
});

test('明暗主题读写与持久化', () => {
  const map = new Map();
  global.wx = {
    getStorageSync: (k) => (map.has(k) ? map.get(k) : ''),
    setStorageSync: (k, v) => map.set(k, v),
    setNavigationBarColor: () => {},
  };
  const theme = require('../utils/theme');
  assert.equal(theme.getTheme(), 'light');
  assert.equal(theme.setTheme('dark'), 'dark');
  assert.equal(theme.getTheme(), 'dark');
  assert.equal(theme.setTheme('light'), 'light');
  assert.equal(theme.getTheme(), 'light');
  delete global.wx;
});
