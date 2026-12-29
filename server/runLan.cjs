/**
 * 局域网同步主机 · 独立启动脚本
 *
 * 不依赖 Electron：任何一台装了 Node.js 的电脑都能充当局域网主机，
 * 其他电脑在浏览器里打开 http://主机IP:8730 即可接入同步。
 *
 * 用法：
 *   npm run lan              # 默认端口 8730，数据存在 sync-data/
 *   node server/runLan.js --port 9000 --dir D:\erp-sync
 */

'use strict';

const path = require('node:path');
const { startSyncServer, localAddresses } = require('./syncServer.cjs');

function readArg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  if (index >= 0 && process.argv[index + 1]) return process.argv[index + 1];
  return fallback;
}

async function main() {
  const port = Number(readArg('port', process.env.ERP_SYNC_PORT || 8730));
  const dataDir = path.resolve(readArg('dir', path.join(process.cwd(), 'sync-data')));
  const name = readArg('name', '进销存局域网主机');

  const { server } = await startSyncServer({ port, dataDir, name });

  const addresses = localAddresses();
  console.log('');
  console.log('  进销存局域网同步主机已启动');
  console.log('  ----------------------------------------');
  console.log(`  同步端口：${port}`);
  console.log(`  数据目录：${dataDir}`);
  console.log('  局域网内其他电脑可访问：');
  for (const addr of addresses) {
    console.log(`    http://${addr}:${port}`);
  }
  console.log(`    http://127.0.0.1:${port}（本机）`);
  console.log('  ----------------------------------------');
  console.log('  按 Ctrl+C 停止服务');
  console.log('');

  const shutdown = () => {
    console.log('\n正在停止局域网同步主机…');
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((e) => {
  console.error('局域网同步主机启动失败：', e instanceof Error ? e.message : e);
  process.exit(1);
});
