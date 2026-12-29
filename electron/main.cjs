/**
 * Electron 主进程
 *
 * 职责：
 * - 创建应用窗口（渲染进程持有 IndexedDB 数据库，主进程不做数据操作）
 * - 启动局域网同步服务（对外提供 /api/sync/* 接口）
 * - 提供文件读写 IPC（备份文件另存、异地备份目录）
 * - 托盘与菜单
 */

'use strict';

const { app, BrowserWindow, ipcMain, dialog, Menu, shell, Tray, nativeImage } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { startSyncServer, localAddresses } = require('../server/syncServer.cjs');

// 无 GPU 环境（虚拟机 / 纯服务器 / 云电脑）下禁用硬件加速，保证能正常出窗口。
// 仅调用 app.disableHardwareAcceleration() 不够：Chromium 仍会拉起独立的 GPU 进程，
// 在无显卡驱动的机器上该进程会以 exit_code=5 崩溃并触发
// "GPU process isn't usable. Goodbye." 导致整个应用退出，
// 因此还要显式关掉 GPU 合成、软件光栅化与沙箱。
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('disable-gpu-compositing');
app.commandLine.appendSwitch('disable-software-rasterizer');
app.commandLine.appendSwitch('disable-gpu-sandbox');
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('disable-dev-shm-usage');

/** 窗口引用 */
let mainWindow = null;
/** 局域网同步服务 */
let syncServer = null;
/** 托盘 */
let tray = null;
/** 同步服务端口 */
const SYNC_PORT = Number(process.env.ERP_SYNC_PORT || 8730);

/** 数据目录：用户数据目录下 */
function dataDir() {
  const dir = path.join(app.getPath('userData'), 'sync-data');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** 创建主窗口 */
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    title: '进销存管理系统',
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  // 开发模式加载 vite dev server，打包后加载本地文件
  const devServer = process.env.VITE_DEV_SERVER_URL;
  if (devServer) {
    mainWindow.loadURL(devServer);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  // 外部链接用系统浏览器打开
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

/** 启动局域网同步服务 */
async function startLanServer() {
  if (syncServer) return syncServer;
  syncServer = await startSyncServer({
    port: SYNC_PORT,
    dataDir: dataDir(),
    name: '进销存局域网主机',
  });
  const addresses = localAddresses();
  const lanUrl = `http://${addresses[0] || '127.0.0.1'}:${syncServer.port}`;
  console.log(`[局域网同步服务已启动] ${lanUrl}`);
  console.log(`[局域网内其他电脑可用该地址访问本机数据]`);
  return syncServer;
}

/** 应用菜单 */
function buildMenu() {
  const template = [
    {
      label: '文件',
      submenu: [
        {
          label: '数据备份',
          click: () => mainWindow?.webContents.send('menu:backup'),
        },
        {
          label: '导出备份文件',
          click: () => mainWindow?.webContents.send('menu:export-backup'),
        },
        { type: 'separator' },
        { role: 'quit', label: '退出' },
      ],
    },
    {
      label: '视图',
      submenu: [
        { role: 'reload', label: '重新加载' },
        { role: 'toggledevtools', label: '开发者工具' },
        { type: 'separator' },
        { role: 'resetzoom', label: '实际大小' },
        { role: 'zoomin', label: '放大' },
        { role: 'zoomout', label: '缩小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '全屏' },
      ],
    },
    {
      label: '帮助',
      submenu: [
        {
          label: '局域网访问地址',
          click: () => {
            const addresses = localAddresses();
            const url = `http://${addresses[0] || '127.0.0.1'}:${SYNC_PORT}`;
            void dialog.showMessageBox(mainWindow, {
              type: 'info',
              title: '局域网访问地址',
              message: '局域网内其他电脑可在浏览器中打开以下地址访问本机数据：',
              detail: url,
            });
          },
        },
        { role: 'about', label: '关于' },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/** 注册 IPC */
function registerIpc() {
  // 选择目录（异地备份）
  ipcMain.handle('dialog:select-directory', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择异地备份目录',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || result.filePaths.length === 0) return { ok: false, canceled: true };
    return { ok: true, path: result.filePaths[0] };
  });

  // 选择文件（导入备份）
  ipcMain.handle('dialog:select-file', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择备份文件',
      properties: ['openFile'],
      filters: [{ name: '备份文件', extensions: ['json'] }],
    });
    if (result.canceled || result.filePaths.length === 0) return { ok: false, canceled: true };
    try {
      const content = fs.readFileSync(result.filePaths[0], 'utf8');
      return { ok: true, path: result.filePaths[0], content };
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : '读取文件失败' };
    }
  });

  // 保存备份文件到指定目录
  ipcMain.handle('backup:write-file', async (_event, payload) => {
    try {
      const { directory, fileName, content } = payload;
      if (!directory || !fileName) return { ok: false, message: '目录或文件名为空' };
      fs.mkdirSync(directory, { recursive: true });
      const target = path.join(directory, fileName);
      fs.writeFileSync(target, content, 'utf8');
      return { ok: true, path: target, message: `已保存到 ${target}` };
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : '写入失败' };
    }
  });

  // 打开系统文件夹
  ipcMain.handle('shell:open-path', async (_event, target) => {
    if (!target) return { ok: false, message: '路径为空' };
    const err = await shell.openPath(target);
    return err ? { ok: false, message: err } : { ok: true };
  });

  // 局域网服务状态
  ipcMain.handle('lan:status', async () => {
    const addresses = localAddresses();
    return {
      running: !!syncServer,
      port: SYNC_PORT,
      addresses,
      url: `http://${addresses[0] || '127.0.0.1'}:${SYNC_PORT}`,
    };
  });
}

/** 应用启动 */
app.whenReady().then(async () => {
  registerIpc();
  buildMenu();
  await startLanServer();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  if (syncServer) {
    syncServer.server.close();
    syncServer = null;
  }
});

module.exports = { nativeImage, Tray };
