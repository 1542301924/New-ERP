/**
 * 局域网同步 · 核心类型定义
 *
 * 设计基线（冻结于 M4）：
 * - Q6.1-D：离线优先本地库 + LAN/云端可选同步（断网照常开单，联网自动合并）
 * - Q6.2-B：按单据/字段级版本号自动合并，库存变更以事务流水重放
 * - Q5.1-A：Windows + Mac（浏览器/Electron）为一期主战场
 *
 * 同步三要素：
 * 1. 事实表（append-only）：库存流水、单据明细 —— 按 id 并集合并，永不覆盖
 * 2. 状态表：商品/客户/仓库等 —— 字段级版本号合并，逐字段取新
 * 3. 派生表：库存批次 —— 不直接同步，由事务流水重放得出，保证多端结存一致
 */

/** 参与同步的业务表（stockBatches 为派生表，不在其中） */
export type SyncTable =
  | 'accountSets'
  | 'warehouses'
  | 'categories'
  | 'products'
  | 'partners'
  | 'departments'
  | 'documents'
  | 'documentItems'
  | 'stockFlows'
  | 'kitComponents'
  | 'ledgerEntries'
  | 'printTemplates';

/**
 * 参与同步的业务表。
 *
 * **不含 operators / roles**：账号与角色属本机配置，跨机同步会带来口令哈希
 * 泄露风险与角色 id 冲突；每台机器保留自己的登录账号（与 Q6.3-A
 * 「还原不动账号」的口径一致）。
 */
export const SYNC_TABLES: SyncTable[] = [
  'accountSets', 'warehouses', 'categories', 'products', 'partners',
  'departments', 'documents', 'documentItems', 'stockFlows',
  'kitComponents', 'ledgerEntries', 'printTemplates',
];

/**
 * 事实表：只增不改，同步时按 id 并集去重，绝不做字段覆盖。
 * 库存结存正确性依赖于此（Q6.2-B「库存变更以事务流水重放」）。
 */
export const FACT_TABLES: SyncTable[] = ['documentItems', 'stockFlows'];

/**
 * 派生表：由事实流水重放得出，不同步其内容，仅本地重算。
 */
export const DERIVED_TABLES = ['stockBatches'] as const;

/** 操作日志与单号流水表：不随同步传输，各机独立 */
export const LOCAL_ONLY_TABLES = ['auditLogs', 'sequences'];

/** 虚拟字段名：用于承载「删除墓碑」的字段级版本 */
export const DELETED_FIELD = '__deleted';

/** 一条记录的同步态 */
export interface SyncRecord {
  id: string;
  data: Record<string, unknown>;
  /** 字段级版本号：字段名 → 版本（越大越新） */
  fieldVersions: Record<string, number>;
  /** 整行版本号（等于所有字段版本的最大值） */
  version: number;
  /** 是否已被删除（墓碑） */
  deleted: boolean;
  updatedAt: string;
}

/** 一条同步变更（从某台机器产生，推送给对端） */
export interface SyncChange {
  /** 变更唯一 id（幂等键） */
  id: string;
  accountId: string;
  table: SyncTable;
  entityId: string;
  op: 'upsert' | 'delete';
  /** 本次变更涉及字段及其版本号 */
  fieldVersions: Record<string, number>;
  /** 变更字段的值；delete 时为空对象 */
  payload: Record<string, unknown>;
  /** 整行版本号 */
  version: number;
  createdAt: string;
  /** 产生该变更的设备 id */
  deviceId: string;
}

/** 全量快照（首次加入局域网时拉取） */
export interface SyncSnapshot {
  accountId: string;
  tables: Partial<Record<SyncTable, SyncRecord[]>>;
  /** 快照对应的全局版本号 */
  version: number;
  createdAt: string;
}

/** 推送请求 */
export interface SyncPushPayload {
  accountId: string;
  deviceId: string;
  changes: SyncChange[];
  /** 本端已知的对端版本号 */
  baseVersion: number;
}

/** 推送结果 */
export interface SyncPushResult {
  ok: boolean;
  /** 对端已接收的变更 id */
  accepted: string[];
  /** 对端当前版本号 */
  serverVersion: number;
  /** 中文提示 */
  message: string;
}

/** 拉取请求 */
export interface SyncPullPayload {
  accountId: string;
  deviceId: string;
  /** 客户端已同步到的版本号 */
  sinceVersion: number;
  /** 是否请求全量快照 */
  full?: boolean;
}

/** 拉取结果 */
export interface SyncPullResult {
  ok: boolean;
  changes: SyncChange[];
  snapshot?: SyncSnapshot;
  /** 对端当前版本号 */
  serverVersion: number;
  message: string;
}

/** 对端（局域网主机）信息 */
export interface SyncPeerInfo {
  name: string;
  /** 主机地址，如 http://192.168.1.20:8730 */
  address: string;
  /** 是否为可写主机 */
  isServer: boolean;
  version: number;
  accounts: string[];
  online: boolean;
  message: string;
}

/**
 * 传输层抽象：把变更包送到对端 / 从对端取变更包。
 * HTTP、WebSocket、本地内存、文件目录均可实现同一接口。
 */
export interface ISyncTransport {
  readonly name: string;
  /** 探测对端信息 */
  info(): Promise<SyncPeerInfo>;
  /** 推送本端变更 */
  push(payload: SyncPushPayload): Promise<SyncPushResult>;
  /** 拉取对端变更 */
  pull(payload: SyncPullPayload): Promise<SyncPullResult>;
}

/**
 * 服务端抽象：维护权威副本并提供增量。
 * 局域网主机用它接收各客户端变更，并给其他客户端分发。
 */
export interface ISyncServer {
  readonly name: string;
  /** 接收一批变更（幂等，重复 id 直接忽略） */
  receive(changes: SyncChange[]): Promise<{ accepted: string[]; version: number }>;
  /** 取某版本号之后的增量变更 */
  changesSince(accountId: string, sinceVersion: number): Promise<SyncChange[]>;
  /** 取全量快照 */
  snapshot(accountId: string): Promise<SyncSnapshot>;
  /** 当前全局版本号 */
  version(accountId: string): Promise<number>;
}

/** 合并后冲突信息 */
export interface MergeConflict {
  table: string;
  entityId: string;
  field: string;
  localVersion: number;
  remoteVersion: number;
  /** 中文说明 */
  reason: string;
}

/** 单次同步的结果摘要 */
export interface SyncResult {
  ok: boolean;
  pulled: number;
  pushed: number;
  applied: number;
  conflicts: MergeConflict[];
  /** 重放重算的库存条目数 */
  replayedItems: number;
  /** 因跨机单号重复而被改号的单据数 */
  renamedDocs: number;
  durationMs: number;
  message: string;
}

/** 备份包格式（Q6.3-B） */
export interface BackupPackage {
  /** 包格式版本 */
  format: number;
  /** 数据所属账套 */
  accountId: string;
  accountName: string;
  /** 导出时间 */
  exportedAt: string;
  /** 导出人 */
  exportedBy: string;
  /** 业务表数据 */
  tables: Record<string, Record<string, unknown>[]>;
  /** 是否包含账号与角色（Q6.3-A：还原时不动账号日志） */
  includeAccounts: boolean;
  /** 校验值 */
  checksum: string;
}
