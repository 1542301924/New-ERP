/**
 * PWA 注册与安装引导。
 * 仅在安全上下文（https 或 localhost）且非 Electron 桌面端启用 Service Worker；
 * 桌面端由 Electron 直接加载本地 dist，无需 SW 干扰。
 */

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;

export function registerServiceWorker(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  if (!window.isSecureContext) return;
  // Electron 桌面端不注册 SW
  const proc = (window as unknown as { process?: { type?: string } }).process;
  if (proc?.type === 'renderer') return;

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // 注册失败不影响离线业务库（IndexedDB）正常工作
    });
  });
}

/** 当前是否以独立应用（已安装 PWA）方式运行 */
export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(display-mode: standalone)').matches
    || (window.navigator as unknown as { standalone?: boolean }).standalone === true;
}

/** 是否有可用的原生安装提示 */
export function canPromptInstall(): boolean {
  return deferredPrompt !== null;
}

/** 触发浏览器安装流程；返回是否成功弹出 */
export async function promptInstall(): Promise<boolean> {
  if (!deferredPrompt) return false;
  const prompt = deferredPrompt;
  deferredPrompt = null;
  await prompt.prompt();
  const choice = await prompt.userChoice;
  return choice.outcome === 'accepted';
}
