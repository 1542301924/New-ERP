/**
 * 明暗主题令牌：与桌面端 src/theme.ts 的 CHAT_TOKENS 完全一致。
 * 黑白灰中性色阶 + 单一低饱和强调色，克制留白（ChatGPT 式界面思路）。
 */
const THEME_KEY = 'erp_mp_theme';

const CHAT_TOKENS = {
  light: {
    bg: '#ffffff', sidebar: '#f9f9f9', hover: '#ececec', border: '#e5e5e5',
    ink: '#0d0d0d', muted: '#707070', accent: '#0d0d0d', accentInk: '#ffffff',
    success: '#2e7d5b', warning: '#a16207', error: '#c2413b',
    navBg: '#ffffff', navFront: '#000000',
  },
  dark: {
    bg: '#212121', sidebar: '#171717', hover: '#2f2f2f', border: '#3a3a3a',
    ink: '#ececec', muted: '#9b9b9b', accent: '#f5f5f5', accentInk: '#171717',
    success: '#4ade80', warning: '#fbbf24', error: '#f87171',
    navBg: '#212121', navFront: '#ffffff',
  },
};

function getTheme() {
  try {
    const stored = typeof wx !== 'undefined' && wx.getStorageSync ? wx.getStorageSync(THEME_KEY) : '';
    return stored === 'dark' ? 'dark' : 'light';
  } catch (_) {
    return 'light';
  }
}

function setTheme(mode) {
  const next = mode === 'dark' ? 'dark' : 'light';
  try {
    if (typeof wx !== 'undefined' && wx.setStorageSync) wx.setStorageSync(THEME_KEY, next);
    if (typeof wx !== 'undefined' && wx.setNavigationBarColor) {
      const t = CHAT_TOKENS[next];
      wx.setNavigationBarColor({ frontColor: t.navFront, backgroundColor: t.navBg });
    }
  } catch (_) {}
  return next;
}

function applyTheme(pageInstance, mode) {
  const next = mode || getTheme();
  if (typeof wx !== 'undefined' && wx.setNavigationBarColor) {
    const t = CHAT_TOKENS[next];
    wx.setNavigationBarColor({ frontColor: t.navFront, backgroundColor: t.navBg });
  }
  if (pageInstance && pageInstance.setData) pageInstance.setData({ theme: next });
  return next;
}

module.exports = { THEME_KEY, CHAT_TOKENS, getTheme, setTheme, applyTheme };
