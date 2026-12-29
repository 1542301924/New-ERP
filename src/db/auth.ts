import type { Operator, Role } from './types';

export interface PermissionGroup {
  group: string;
  items: { code: string; label: string }[];
}

/** 权限清单：菜单 + 操作 + 数据范围，界面全部中文展示 */
export const PERMISSION_GROUPS: PermissionGroup[] = [
  {
    group: '菜单权限',
    items: [
      { code: 'menu.home', label: '主界面与统计入口' },
      { code: 'menu.inbound', label: '入库管理' },
      { code: 'menu.outbound', label: '出库管理' },
      { code: 'menu.stock', label: '库存管理' },
      { code: 'menu.reports', label: '统计报表' },
      { code: 'menu.partners', label: '往来帐款' },
      { code: 'menu.system', label: '系统设置' },
    ],
  },
  {
    group: '操作权限',
    items: [
      { code: 'action.view', label: '查看数据' },
      { code: 'action.create', label: '新增单据/资料' },
      { code: 'action.edit', label: '修改资料' },
      { code: 'action.delete', label: '删除资料' },
      { code: 'action.audit', label: '审核销售单' },
      { code: 'action.void', label: '撤销单据' },
      { code: 'action.print', label: '打印与预览' },
      { code: 'action.export', label: '导出数据' },
      { code: 'action.editTemplate', label: '编辑打印模板' },
    ],
  },
];

export const ALL_PERMISSIONS = PERMISSION_GROUPS.flatMap((g) => g.items.map((i) => i.code));

export function defaultAdminPermissions(): string[] {
  return [...ALL_PERMISSIONS];
}

export function hasPermission(operator: Operator | null, role: Role | undefined, code: string): boolean {
  if (!operator || !role || !role.enabled || !operator.enabled) return false;
  if (role.permissions.includes('*')) return true;
  return role.permissions.includes(code);
}

export function canAccessWarehouse(operator: Operator | null, warehouseId: string): boolean {
  if (!operator) return false;
  return operator.warehouseIds.length === 0 || operator.warehouseIds.includes(warehouseId);
}

export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function hashPassword(plain: string, salt: string): Promise<string> {
  return sha256Hex(`${salt}:${plain}`);
}

export function makeSalt(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
