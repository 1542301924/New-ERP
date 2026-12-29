/**
 * 局域网同步服务端（Node 侧，零外部依赖）
 *
 * 职责：
 * - 接收各客户端推送的变更，保存为权威副本
 * - 按版本号向客户端分发增量变更
 * - 提供全量快照，供新客户端首次接入
 *
 * 存储：单个 JSON 文件（dataDir/sync-server.json），原子写入。
 * 一期规模（单机小团队）足够；后续可替换为 SQLite 而不影响接口。
 */

'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const FACT_TABLES = ['documentItems', 'stockFlows'];

/** 默认端口 */
const DEFAULT_PORT = 8730;

/**
 * 字段值比较：与客户端 src/sync/merge.ts 的 isSameValue 保持一致。
 */
function isSameValue(a, b) {
  if (a === b) return true;
  if (a === null || a === undefined || b === null || b === undefined) return false;
  if (typeof a === 'object' || typeof b === 'object') {
    return JSON.stringify(a) === JSON.stringify(b);
  }
  return false;
}

/**
 * 字段级择新：与客户端 src/sync/merge.ts 的 pickNewer **必须完全一致**，
 * 否则主机快照与客户端合并结果会不一致，各端数据发散。
 *
 * 规则：
 * 1. 版本号大者胜
 * 2. 版本号相同时，按字段内容的 JSON 字典序取大者（确定性收敛）
 */
function pickNewer(localVersion, localValue, remoteVersion, remoteValue) {
  if (remoteVersion > localVersion) return 'remote';
  if (localVersion > remoteVersion) return 'local';
  if (isSameValue(localValue, remoteValue)) return 'local';
  const localText = JSON.stringify(localValue === undefined ? null : localValue);
  const remoteText = JSON.stringify(remoteValue === undefined ? null : remoteValue);
  return remoteText > localText ? 'remote' : 'local';
}

class SyncStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    // 内存模式：不落盘，仅用于测试与嵌入式场景
    this.inMemory = dataDir === ':memory:';
    this.file = this.inMemory ? '' : path.join(dataDir, 'sync-server.json');
    /** accountId → { version, changes: Map<changeId, change> } */
    this.accounts = new Map();
    if (!this.inMemory) this.load();
  }

  load() {
    try {
      if (!fs.existsSync(this.file)) return;
      const raw = fs.readFileSync(this.file, 'utf8');
      const data = JSON.parse(raw);
      for (const [accountId, account] of Object.entries(data.accounts || {})) {
        const changes = new Map();
        for (const change of account.changes || []) changes.set(change.id, change);
        this.accounts.set(accountId, { version: account.version || 0, changes });
      }
    } catch (e) {
      // 数据文件损坏时不阻断启动，改用空库
      this.accounts = new Map();
    }
  }

  save() {
    if (this.inMemory) return;
    const data = { savedAt: new Date().toISOString(), accounts: {} };
    for (const [accountId, account] of this.accounts) {
      data.accounts[accountId] = {
        version: account.version,
        changes: [...account.changes.values()],
      };
    }
    fs.mkdirSync(this.dataDir, { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
    fs.renameSync(tmp, this.file);
  }

  ensureAccount(accountId) {
    if (!this.accounts.has(accountId)) {
      this.accounts.set(accountId, { version: 0, changes: new Map() });
    }
    return this.accounts.get(accountId);
  }

  /** 接收变更（幂等） */
  receive(changes) {
    const accepted = [];
    for (const change of changes || []) {
      if (!change || !change.accountId || !change.id) continue;
      const account = this.ensureAccount(change.accountId);
      if (account.changes.has(change.id)) continue;
      account.version += 1;
      const stored = { ...change, serverVersion: account.version };
      account.changes.set(change.id, stored);
      accepted.push(change.id);
    }
    if (accepted.length > 0) this.save();
    return accepted;
  }

  /** 取某版本之后的增量变更 */
  changesSince(accountId, sinceVersion) {
    const account = this.accounts.get(accountId);
    if (!account) return { changes: [], version: 0 };
    const changes = [...account.changes.values()]
      .filter((c) => (c.serverVersion || 0) > sinceVersion)
      .sort((a, b) => (a.serverVersion || 0) - (b.serverVersion || 0));
    return { changes, version: account.version };
  }

  /** 全量快照：按 id 合并所有变更 */
  snapshot(accountId) {
    const account = this.accounts.get(accountId);
    if (!account) {
      return { accountId, tables: {}, version: 0, createdAt: new Date().toISOString() };
    }
    const tables = {};
    const records = {};
    const ordered = [...account.changes.values()]
      .sort((a, b) => (a.serverVersion || 0) - (b.serverVersion || 0));

    for (const change of ordered) {
      if (!change.table) continue;
      if (!tables[change.table]) tables[change.table] = [];
      if (!records[change.table]) records[change.table] = new Map();

      const map = records[change.table];
      const existing = map.get(change.entityId);

      if (FACT_TABLES.includes(change.table)) {
        // 事实表：并集去重
        if (existing) continue;
        const record = {
          id: change.entityId,
          data: { ...change.payload },
          fieldVersions: { ...change.fieldVersions },
          version: change.version,
          deleted: false,
          updatedAt: change.createdAt,
        };
        map.set(change.entityId, record);
        tables[change.table].push(record);
        continue;
      }

      // 状态表：字段级合并
      if (!existing) {
        const record = {
          id: change.entityId,
          data: { ...change.payload },
          fieldVersions: { ...change.fieldVersions },
          version: change.version,
          deleted: change.op === 'delete',
          updatedAt: change.createdAt,
        };
        map.set(change.entityId, record);
        tables[change.table].push(record);
        continue;
      }

      for (const [field, value] of Object.entries(change.payload || {})) {
        const remoteVersion = change.fieldVersions?.[field] ?? change.version;
        const localVersion = existing.fieldVersions[field] ?? 0;
        const winner = pickNewer(localVersion, existing.data[field], remoteVersion, value);
        if (winner === 'remote') {
          existing.data[field] = value;
          existing.fieldVersions[field] = remoteVersion;
        }
      }
      // 删除墓碑同样按版本号比较（与客户端一致）
      if (change.op === 'delete') {
        const remoteDeletedVersion = change.fieldVersions?.__deleted ?? change.version;
        const localDeletedVersion = existing.fieldVersions.__deleted ?? 0;
        const winner = pickNewer(localDeletedVersion, existing.deleted, remoteDeletedVersion, true);
        if (winner === 'remote') {
          existing.deleted = true;
          existing.fieldVersions.__deleted = remoteDeletedVersion;
        }
      }
      existing.version = Math.max(existing.version, change.version);
      existing.updatedAt = change.createdAt > existing.updatedAt ? change.createdAt : existing.updatedAt;
    }

    // 删除已墓碑的记录
    for (const table of Object.keys(tables)) {
      tables[table] = tables[table].filter((r) => !r.deleted);
    }

    return {
      accountId,
      tables,
      version: account.version,
      createdAt: new Date().toISOString(),
    };
  }

  version(accountId) {
    const account = this.accounts.get(accountId);
    return account ? account.version : 0;
  }

  accountIds() {
    return [...this.accounts.keys()];
  }
}

/** 局域网 IP 列表（供客户端填写主机地址） */
function localAddresses() {
  const out = [];
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const item of interfaces[name] || []) {
      if (item.family === 'IPv4' && !item.internal) out.push(item.address);
    }
  }
  return out;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

/**
 * 启动局域网同步服务。
 * @param {object} options
 * @param {number} [options.port]
 * @param {string} [options.dataDir]
 * @param {string} [options.name]
 * @returns {Promise<{server: import('http').Server, port: number, store: SyncStore}>}
 */
async function startSyncServer(options = {}) {
  // port 显式传 0 时表示「由系统分配空闲端口」（测试与多实例场景用），
  // 不能用 `options.port || DEFAULT_PORT`——0 是 falsy，会被错误地退回默认端口。
  const port = options.port === undefined || options.port === null
    ? DEFAULT_PORT
    : Number(options.port);
  const dataDir = options.dataDir || path.join(process.cwd(), 'sync-data');
  const serverName = options.name || '进销存局域网主机';

  const store = new SyncStore(dataDir);

  const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      res.end();
      return;
    }

    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

    try {
      if (url.pathname === '/api/sync/info' && req.method === 'GET') {
        sendJson(res, 200, {
          name: serverName,
          address: `http://${localAddresses()[0] || '127.0.0.1'}:${port}`,
          isServer: true,
          version: store.accountIds().reduce((sum, id) => sum + store.version(id), 0),
          accounts: store.accountIds(),
          online: true,
          message: '局域网主机运行中',
        });
        return;
      }

      if (url.pathname === '/api/sync/push' && req.method === 'POST') {
        const body = await readBody(req);
        const accepted = store.receive(body.changes || []);
        sendJson(res, 200, {
          ok: true,
          accepted,
          serverVersion: store.version(body.accountId),
          message: accepted.length > 0
            ? `已接收 ${accepted.length} 条变更`
            : '没有新变更需要接收',
        });
        return;
      }

      if (url.pathname === '/api/sync/pull' && req.method === 'POST') {
        const body = await readBody(req);
        const accountId = body.accountId || '';
        const since = Number(body.sinceVersion || 0);
        const { changes, version } = store.changesSince(accountId, since);
        const snapshot = body.full
          ? store.snapshot(accountId)
          : undefined;
        sendJson(res, 200, {
          ok: true,
          changes,
          snapshot,
          serverVersion: version,
          message: changes.length > 0
            ? `同步 ${changes.length} 条变更`
            : '已是最新，无需更新',
        });
        return;
      }

      if (url.pathname === '/api/sync/snapshot' && req.method === 'POST') {
        const body = await readBody(req);
        sendJson(res, 200, {
          ok: true,
          ...store.snapshot(body.accountId || ''),
          message: '已获取全量快照',
        });
        return;
      }

      sendJson(res, 404, { ok: false, message: '接口不存在' });
    } catch (e) {
      sendJson(res, 500, {
        ok: false,
        message: e instanceof Error ? e.message : '服务器内部错误',
      });
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '0.0.0.0', resolve);
  });

  // port 传 0 时实际端口由系统分配，这里回填真实端口供调用方使用
  const actualPort = (server.address() && server.address().port) || port;

  return { server, port: actualPort, store };
}

module.exports = { startSyncServer, SyncStore, localAddresses, DEFAULT_PORT };
