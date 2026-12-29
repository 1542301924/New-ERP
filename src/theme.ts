import { createTheme } from '@mui/material/styles';
import { zhCN } from '@mui/material/locale';

/**
 * 设计语言：克制、留白、黑白灰为主，侧边栏驱动（参考 ChatGPT 的界面思路）。
 * 仅使用一套中性色阶 + 单一低饱和强调色，避免高饱和蓝底与彩色卡片堆叠。
 */
const CHAT_TOKENS = {
  light: {
    bg: '#ffffff', sidebar: '#f9f9f9', hover: '#ececec', border: '#e5e5e5',
    ink: '#0d0d0d', muted: '#707070', accent: '#0d0d0d',
  },
  dark: {
    bg: '#212121', sidebar: '#171717', hover: '#2f2f2f', border: '#3a3a3a',
    ink: '#ececec', muted: '#9b9b9b', accent: '#f5f5f5',
  },
};

/** 与当前主题同步的中性色令牌，供少量内联样式使用 */
export const CHAT_COLORS = { ...CHAT_TOKENS.light };

export function buildTheme(mode: 'light' | 'dark') {
  const isLight = mode === 'light';
  Object.assign(CHAT_COLORS, CHAT_TOKENS[mode]);
  const { bg, hover, border, ink, muted, accent } = CHAT_COLORS;

  return createTheme(
    {
      palette: {
        mode,
        primary: { main: accent, contrastText: isLight ? '#ffffff' : '#171717' },
        secondary: { main: muted },
        background: { default: bg, paper: bg },
        text: { primary: ink, secondary: muted },
        divider: border,
        success: { main: isLight ? '#2e7d5b' : '#4ade80' },
        warning: { main: isLight ? '#a16207' : '#fbbf24' },
        error: { main: isLight ? '#c2413b' : '#f87171' },
        info: { main: isLight ? '#3f3f46' : '#d4d4d4' },
      },
      shape: { borderRadius: 10 },
      typography: {
        fontFamily: 'ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
        fontSize: 14,
        h4: { fontWeight: 600, letterSpacing: '-0.02em' },
        h5: { fontWeight: 600, letterSpacing: '-0.015em' },
        h6: { fontWeight: 600, letterSpacing: '-0.01em' },
        subtitle1: { fontWeight: 600 },
        subtitle2: { fontWeight: 600 },
        button: { textTransform: 'none', fontWeight: 500, fontSize: 13.5 },
      },
      components: {
        MuiCssBaseline: {
          styleOverrides: {
            body: { WebkitFontSmoothing: 'antialiased', MozOsxFontSmoothing: 'grayscale' },
          },
        },
        MuiButton: {
          defaultProps: { disableElevation: true },
          styleOverrides: {
            root: { borderRadius: 999, padding: '6px 16px', minHeight: 34 },
            contained: {
              backgroundColor: accent,
              color: isLight ? '#ffffff' : '#171717',
              '&:hover': { backgroundColor: isLight ? '#2b2b2b' : '#e5e5e5' },
            },
            outlined: {
              borderColor: border,
              color: ink,
              '&:hover': { borderColor: isLight ? '#c4c4c4' : '#5a5a5a', backgroundColor: hover },
            },
            text: { color: ink, '&:hover': { backgroundColor: hover } },
          },
        },
        MuiIconButton: {
          styleOverrides: {
            root: { borderRadius: 999, color: muted, '&:hover': { backgroundColor: hover, color: ink } },
          },
        },
        MuiPaper: {
          styleOverrides: {
            root: { backgroundImage: 'none', borderColor: border },
          },
        },
        MuiOutlinedInput: {
          styleOverrides: {
            root: {
              borderRadius: 10,
              backgroundColor: isLight ? '#ffffff' : '#262626',
              '& .MuiOutlinedInput-notchedOutline': { borderColor: border },
              '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: isLight ? '#b8b8b8' : '#6b6b6b' },
              '&.Mui-focused .MuiOutlinedInput-notchedOutline': { borderColor: isLight ? '#525252' : '#d4d4d4', borderWidth: 1 },
            },
          },
        },
        MuiInputLabel: {
          styleOverrides: {
            root: { color: muted, '&.Mui-focused': { color: ink } },
          },
        },
        MuiTableCell: {
          styleOverrides: {
            root: { fontSize: 13.5, padding: '10px 14px', borderBottom: `1px solid ${border}` },
            head: { fontWeight: 500, fontSize: 12.5, color: muted, backgroundColor: 'transparent', whiteSpace: 'nowrap' },
          },
        },
        MuiTableContainer: {
          styleOverrides: {
            root: { border: `1px solid ${border}`, borderRadius: 12, backgroundColor: bg },
          },
        },
        MuiTableRow: {
          styleOverrides: {
            root: { '&:last-child td': { borderBottom: 0 }, '&:hover': { backgroundColor: isLight ? '#fafafa' : '#262626' } },
          },
        },
        MuiDialog: {
          styleOverrides: {
            paper: { borderRadius: 16, border: `1px solid ${border}`, boxShadow: isLight ? '0 12px 40px rgba(0,0,0,.08)' : '0 12px 40px rgba(0,0,0,.4)' },
          },
        },
        MuiDialogTitle: {
          styleOverrides: { root: { fontWeight: 600, fontSize: 18, padding: '20px 24px 12px' } },
        },
        MuiDialogContent: {
          styleOverrides: { root: { padding: '8px 24px 20px' } },
        },
        MuiDialogActions: {
          styleOverrides: { root: { padding: '12px 24px 20px', gap: 8 } },
        },
        MuiTab: {
          styleOverrides: {
            root: {
              textTransform: 'none', fontWeight: 500, fontSize: 14, minHeight: 44,
              color: muted, '&.Mui-selected': { color: ink, fontWeight: 600 },
            },
          },
        },
        MuiTabs: {
          styleOverrides: {
            indicator: { backgroundColor: accent, height: 2, borderRadius: 2 },
          },
        },
        MuiChip: {
          styleOverrides: {
            root: { backgroundColor: hover, color: muted, fontWeight: 500, fontSize: 12 },
          },
        },
        MuiAlert: {
          styleOverrides: { root: { borderRadius: 10 } },
        },
        MuiTooltip: {
          styleOverrides: {
            tooltip: { backgroundColor: isLight ? '#262626' : '#eeeeee', color: isLight ? '#ffffff' : '#171717', fontSize: 12, borderRadius: 8 },
          },
        },
      },
    },
    zhCN,
  );
}
