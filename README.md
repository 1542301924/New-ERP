# 佳顺进销存管理系统（New-ERP）

离线优先的进销存与进出入口管理系统，覆盖 **Windows / macOS 桌面端（Web / Electron）**、**移动端浏览器 / PWA** 与 **微信小程序**，支持多仓库、加权平均成本核算与局域网多端同步。

界面采用克制、留白、黑白灰中性色阶的 ChatGPT 式设计语言（浅色 / 深色双主题）。

## 技术栈

| 端 | 技术 |
|---|---|
| 桌面端 | Vite 5 · React 18 · TypeScript 5 (strict) · MUI 5 · Tailwind 3 · Dexie 4 (IndexedDB) · Electron 33 |
| 移动端 | PWA（Service Worker 离线缓存）· 卡片式移动布局 · 摄像头扫码 / 拍照识别 · Web Bluetooth 热敏小票（不支持时降级打印预览） |
| 微信小程序 | 原生微信小程序（WXML / WXSS / JS）· 本地存储 `wx.setStorageSync` · 扫码开单 · 备份导入导出 |
| 同步与测试 | 局域网同步主机（Node HTTP）· 字段级版本合并 · Vitest 2 · Node 内置测试 |

## 目录结构

```text
src/                 桌面前端与移动端 PWA（页面、仓储、同步、打印模板、测试）
electron/            Electron 主进程与 preload
server/              LAN 同步服务（syncServer.cjs / runLan.cjs）
public/              PWA manifest、Service Worker 与图标
scripts/             桌面打包、移动视口 E2E、占用诊断脚本
miniprogram/         原生微信小程序（utils 业务纯函数、pages 5 个 Tab 页、tests）
checklist_dump.txt   开发前需求确认清单
```

## 快速开始

```bash
# Web 桌面端 / 移动端浏览器
npm install
npm run dev          # 本地开发 http://localhost:5173
npm test             # Web 端单测（14 文件 154 用例）
npm run typecheck    # tsc --noEmit
npm run build        # 生产构建
npm run preview      # 预览构建结果

# Electron 桌面端
npm run desktop      # 构建并启动桌面应用
npm run desktop:pack # Windows 打包（输出 release/）

# 局域网同步主机
npm run lan          # 默认 8730 端口

# 微信小程序
cd miniprogram
npm install
npm test             # 业务核算 + 原生工程约束校验（11 用例）
# 用微信开发者工具导入 miniprogram/ 目录即可预览
```

## 交付进度

- **M0–M3**：基础资料、单据开单（入库 / 出库 / 盘点 / 退货等）、库存流水与批次核算、打印模板与报表
- **M4**：Electron 桌面打包、局域网同步（字段级版本合并 + 流水重放 + 跨机重号确定性改号）、备份与还原
- **P1**：移动端浏览器版与 PWA，含移动端专用开单、库存、报表卡片视图
- **P2**：原生微信小程序（本地存储），5 个 Tab 页：首页 / 开单 / 库存 / 报表 / 设置

## 关键业务口径

- **毫整数**：金额以毫为单位（1 元 = 10000 毫），数量以毫件为单位（1 件 = 1000 毫件），避免浮点误差
- **冻结单号**：`前缀 + YYMMDD + 4 位流水`，如 `XS2612290001`；前缀表 RK / RT / SR / FG / XS / XT / LY / LT / PY / PK / SK / FK
- **库存核算**：加权平均成本池（批次号 `AVG`）与 FIFO 出库，禁止负库存；作废仅当批次最后一条流水属于本单时反向冲销
- **离线优先**：Web 端数据存 IndexedDB，经局域网主机多端同步；小程序数据存本地，与桌面端通过备份 JSON 文件交换

## 说明

`node_modules/`、`dist/`、`release/`、`sync-data/` 与 `.workbuddy/` 均为本地依赖、构建产物或工作区数据，已在 `.gitignore` 中忽略，不入库。
