/**
 * 跨模块共享的常量。
 *
 * 单独成文件是为了避免循环依赖：seed 与 sync/baseline 都要用，
 * 而 seed 会 import repositories/templates。
 */

/**
 * 默认账套的**确定性 id**。
 *
 * 局域网同步以「账套」为数据分区键。若每台机器各自 seed 出不同的
 * accountId，数据就会落到不同分区，两端永远同步不到一起。固定 id
 * 让所有新装机器默认落在同一个账套里；用户在系统设置中新建账套时
 * 由系统生成独立 id，不影响默认账套互通。
 */
export const DEFAULT_ACCOUNT_ID = 'acc_default';

/** 初始基础资料的确定性 id（格式：seed_<类型>_<业务键>） */
export function seedId(kind: string, key: string): string {
  return `seed_${kind}_${key}`;
}
