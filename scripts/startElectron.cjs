/**
 * Electron 启动包装器
 *
 * 背景：某些运行环境（CI、IDE 内嵌终端、Node 宿主进程）会预设
 * ELECTRON_RUN_AS_NODE=1。这个变量会让 Electron 以「纯 Node」模式启动，
 * 此时 require('electron') 返回的是可执行文件路径字符串而不是 API 对象，
 * 于是 main.cjs 里的 app.whenReady() 直接抛
 * TypeError: Cannot read properties of undefined (reading 'disableHardwareAcceleration')。
 *
 * 该变量必须在 spawn 之前从子进程环境里删除——进程内部再删已经太晚，
 * 因为 Electron 启动时就已经按该变量决定了运行模式。
 *
 * 用法：
 *   node scripts/startElectron.cjs           # 启动桌面端（加载 dist）
 *   node scripts/startElectron.cjs --dev     # 启动桌面端并连本地 vite dev server
 */

'use strict';

const { spawn } = require('node:child_process');
const path = require('node:path');

// 在普通 Node 环境下 require('electron') 返回二进制路径字符串
const electronBinary = require('electron');

const projectRoot = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const useDevServer = args.includes('--dev');

const env = { ...process.env };
// 关键：清除该变量，Electron 才会以「应用」模式而非「Node」模式启动
delete env.ELECTRON_RUN_AS_NODE;

if (useDevServer) {
  env.VITE_DEV_SERVER_URL = env.VITE_DEV_SERVER_URL || 'http://localhost:5173';
}

const child = spawn(electronBinary, [projectRoot, ...args.filter((a) => a !== '--dev')], {
  env,
  stdio: 'inherit',
  cwd: projectRoot,
});

child.on('error', (e) => {
  console.error('Electron 启动失败：', e instanceof Error ? e.message : e);
  process.exit(1);
});

child.on('close', (code, signal) => {
  if (signal) {
    process.exit(1);
  }
  process.exit(code ?? 0);
});
