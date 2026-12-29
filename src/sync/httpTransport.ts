/**
 * 局域网同步 · HTTP 传输实现
 *
 * 客户端（浏览器 / Electron 渲染进程）通过 fetch 与局域网主机通信。
 * 主机侧由 Electron 主进程或独立 Node 进程承载 syncServer。
 */

import type {
  ISyncTransport,
  SyncPeerInfo,
  SyncPullPayload,
  SyncPullResult,
  SyncPushPayload,
  SyncPushResult,
} from './types';

/** 请求超时（毫秒） */
const REQUEST_TIMEOUT = 15000;

/** 带超时的 fetch */
async function fetchWithTimeout(url: string, init?: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 局域网主机传输实现。
 */
export class HttpSyncTransport implements ISyncTransport {
  readonly name = 'http';
  private baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  /** 修改主机地址 */
  setAddress(baseUrl: string): void {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  /** 当前主机地址 */
  get address(): string {
    return this.baseUrl;
  }

  async info(): Promise<SyncPeerInfo> {
    try {
      const res = await fetchWithTimeout(`${this.baseUrl}/api/sync/info`);
      if (!res.ok) {
        return {
          name: '', address: this.baseUrl, isServer: false, version: 0,
          accounts: [], online: false, message: `主机返回 ${res.status}，请确认地址是否正确`,
        };
      }
      const data = await res.json() as SyncPeerInfo;
      return { ...data, online: true };
    } catch (e) {
      return {
        name: '', address: this.baseUrl, isServer: false, version: 0,
        accounts: [], online: false,
        message: e instanceof Error && e.name === 'AbortError'
          ? '连接局域网主机超时，请检查主机是否开机、网络是否连通'
          : '无法连接局域网主机，请检查地址与网络',
      };
    }
  }

  async push(payload: SyncPushPayload): Promise<SyncPushResult> {
    try {
      const res = await fetchWithTimeout(`${this.baseUrl}/api/sync/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        return {
          ok: false, accepted: [], serverVersion: 0,
          message: `推送失败：主机返回 ${res.status}`,
        };
      }
      return await res.json() as SyncPushResult;
    } catch (e) {
      return {
        ok: false, accepted: [], serverVersion: 0,
        message: e instanceof Error && e.name === 'AbortError'
          ? '推送超时，局域网主机可能已离线'
          : '推送失败，请检查局域网主机',
      };
    }
  }

  async pull(payload: SyncPullPayload): Promise<SyncPullResult> {
    try {
      const res = await fetchWithTimeout(`${this.baseUrl}/api/sync/pull`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        return {
          ok: false, changes: [], serverVersion: 0,
          message: `拉取失败：主机返回 ${res.status}`,
        };
      }
      return await res.json() as SyncPullResult;
    } catch (e) {
      return {
        ok: false, changes: [], serverVersion: 0,
        message: e instanceof Error && e.name === 'AbortError'
          ? '拉取超时，局域网主机可能已离线'
          : '拉取失败，请检查局域网主机',
      };
    }
  }
}
