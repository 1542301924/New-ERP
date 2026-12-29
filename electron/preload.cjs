/**
 * Electron preload 桥接
 *
 * 通过 contextBridge 向渲染进程暴露受限能力：
 * - 备份目录选择与文件读写（异地备份）
 * - 局域网同步服务状态
 * - 系统文件夹打开
 */

'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('erpDesktop', {
  /** 是否运行在桌面端 */
  isDesktop: true,

  /** 选择异地备份目录 */
  selectDirectory: () => ipcRenderer.invoke('dialog:select-directory'),

  /** 选择备份文件并读取内容 */
  selectFile: () => ipcRenderer.invoke('dialog:select-file'),

  /** 把备份内容写入指定目录 */
  writeBackupFile: (directory, fileName, content) =>
    ipcRenderer.invoke('backup:write-file', { directory, fileName, content }),

  /** 打开系统文件夹 */
  openPath: (target) => ipcRenderer.invoke('shell:open-path', target),

  /** 局域网同步服务状态 */
  lanStatus: () => ipcRenderer.invoke('lan:status'),

  /** 订阅主进程菜单事件 */
  onMenu: (channel, handler) => {
    const allowed = ['menu:backup', 'menu:export-backup'];
    if (!allowed.includes(channel)) return () => undefined;
    const listener = () => handler();
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
});
