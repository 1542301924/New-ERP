/**
 * 局域网同步服务端的类型声明（服务端为纯 Node JavaScript 实现）。
 */

import type { SyncChange, SyncSnapshot } from '../src/sync/types';

export interface SyncServerAccount {
  version: number;
  changes: Map<string, SyncChange>;
}

export declare class SyncStore {
  constructor(dataDir: string);
  dataDir: string;
  accounts: Map<string, SyncServerAccount>;
  load(): void;
  save(): void;
  ensureAccount(accountId: string): SyncServerAccount;
  receive(changes: SyncChange[]): string[];
  changesSince(accountId: string, sinceVersion: number): { changes: SyncChange[]; version: number };
  snapshot(accountId: string): SyncSnapshot;
  version(accountId: string): number;
  accountIds(): string[];
}

export declare function localAddresses(): string[];

export declare function startSyncServer(options?: {
  port?: number;
  dataDir?: string;
  name?: string;
}): Promise<{
  server: import('node:http').Server;
  port: number;
  store: SyncStore;
}>;

export declare const DEFAULT_PORT: number;
