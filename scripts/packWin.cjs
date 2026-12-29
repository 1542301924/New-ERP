#!/usr/bin/env node
/**
 * Windows 桌面端打包脚本。
 *
 * 背景：electron-builder 在重新打包时会先清空输出目录。如果上一轮产物
 * 正被外部程序占用（典型场景：应用正在运行、或交付/预览工具打开了
 * release/win-unpacked 下的 app.asar），清空目录会因文件被占用而失败，
 * 表现为 "The process cannot access the file because it is being used by
 * another process"，最终 ERR_ELECTRON_BUILDER_CANNOT_EXECUTE 退出。
 *
 * 处理方式：
 *   1. 打包前检测目标输出目录中的关键产物文件是否被占用；
 *   2. 被占用则自动切换到带时间戳的备用输出目录，保证打包一定能跑完；
 *   3. 打印最终产物路径与占用提示，便于定位。
 *
 * 用法：
 *   node scripts/packWin.cjs            # 目录版（--dir）
 *   node scripts/packWin.cjs --dist     # 生成 NSIS 安装包
 *   node scripts/packWin.cjs --out release/foo   # 指定输出目录
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_OUTPUT = path.join(ROOT, 'release');
const APP_NAME = '佳顺进销存管理系统.exe';

/** 解析命令行参数 */
function parseArgs(argv) {
  const opts = { dist: false, out: null };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--dist') opts.dist = true;
    else if (a === '--dir') opts.dist = false;
    else if (a === '--out') opts.out = argv[++i];
    else if (a.startsWith('--out=')) opts.out = a.slice('--out='.length);
  }
  return opts;
}

/**
 * 检测文件是否被其他进程占用（导致无法删除/覆盖）。
 *
 * Windows 上占用方通常以 FILE_SHARE_READ|FILE_SHARE_WRITE（不含 DELETE）打开文件，
 * 此时其他进程读写正常，但删除 / 重命名会被拒绝 —— 而 electron-builder 清空
 * 输出目录恰恰依赖删除权限。因此这里用「重命名探测」而不是「独占打开探测」：
 * 后者会误判（读写被允许时独占打开也可能成功）。
 */
function isLocked(filePath) {
  if (!fs.existsSync(filePath)) return false;
  const probe = `${filePath}.lockprobe`;
  try {
    fs.renameSync(filePath, probe);
  } catch {
    return true;
  }
  // 探测成功：立刻改回原名
  try {
    fs.renameSync(probe, filePath);
  } catch {
    try { fs.renameSync(probe, filePath); } catch { /* 留待人工处理 */ }
    return true;
  }
  return false;
}

/** 在候选输出目录中找出被占用的关键文件 */
function findLockedArtifacts(outputDir) {
  const candidates = [
    path.join(outputDir, 'win-unpacked', 'resources', 'app.asar'),
    path.join(outputDir, 'win-unpacked', APP_NAME),
  ];
  return candidates.filter((p) => isLocked(p));
}

function timestamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  let outputDir = opts.out ? path.resolve(ROOT, opts.out) : DEFAULT_OUTPUT;

  // 1. 预检占用
  let locked = findLockedArtifacts(outputDir);
  if (locked.length > 0) {
    const fallback = path.join(outputDir, `build-${timestamp()}`);
    console.warn('[packWin] 检测到上一轮产物正被其他进程占用：');
    for (const f of locked) console.warn(`           - ${f}`);
    console.warn('[packWin] 已自动切换输出目录以保证打包完成：');
    console.warn(`           ${fallback}`);
    console.warn('[packWin] 若希望覆盖原目录，请先关闭占用它的程序（如正在运行的桌面端）。');
    outputDir = fallback;
    locked = findLockedArtifacts(outputDir);
    if (locked.length > 0) {
      console.error('[packWin] 备用目录同样被占用，终止打包。');
      process.exit(2);
    }
  }

  // 2. 调用 electron-builder
  const builderArgs = ['electron-builder', '--win'];
  if (!opts.dist) builderArgs.push('--dir');
  builderArgs.push(`--config.directories.output=${outputDir}`);

  console.log(`[packWin] 输出目录: ${outputDir}`);
  const result = spawnSync('npx', builderArgs, {
    cwd: ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });

  if (result.status !== 0) {
    console.error(`[packWin] 打包失败，退出码 ${result.status}`);
    process.exit(result.status ?? 1);
  }

  // 3. 报告产物
  const artifacts = [];
  const unpackedExe = path.join(outputDir, 'win-unpacked', APP_NAME);
  if (fs.existsSync(unpackedExe)) artifacts.push(unpackedExe);
  const installerDir = path.join(outputDir);
  if (fs.existsSync(installerDir)) {
    for (const f of fs.readdirSync(installerDir)) {
      if (f.endsWith('.exe') && !f.includes('unpacked')) {
        artifacts.push(path.join(installerDir, f));
      }
    }
  }
  console.log('[packWin] 打包完成，产物：');
  for (const a of artifacts) console.log(`           ${a}`);
}

main();
