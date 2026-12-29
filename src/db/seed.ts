import { db, nowIso } from './database';
import { DEFAULT_ACCOUNT_ID, seedId } from './constants';
import { ensureBuiltInTemplates } from './repositories/templates';
import { ALL_PERMISSIONS, defaultAdminPermissions, hashPassword, makeSalt } from './auth';
import { qtyToMilli, yuanToMilli } from './money';
import { recordCreate } from '../sync/capture';
import type {
  AccountSet,
  Category,
  Department,
  Operator,
  Partner,
  Product,
  Role,
  Warehouse,
} from './types';

export const DEMO_PASSWORD = 'admin123';

/**
 * 仅在账套表为空时写入初始基础数据；重复调用安全。
 *
 * 写入的同时登记同步变更：初始数据必须能推送到局域网主机，
 * 否则新加入的机器从主机拉到的是空账套。
 */
export async function ensureSeeded(): Promise<void> {
  const existing = await db.accountSets.count();
  if (existing > 0) return;

  const ts = nowIso();
  const accountId = DEFAULT_ACCOUNT_ID;
  const account: AccountSet = {
    id: accountId,
    accountId,
    name: '系统默认账套',
    isDefault: true,
    enabled: true,
    companyName: '请在此填写公司抬头',
    companyAddress: '',
    companyPhone: '',
    printTemplateEditable: true,
    createdAt: ts,
    updatedAt: ts,
  };

  const warehouses: Warehouse[] = [
    { id: seedId('wh', 'WH01'), accountId, code: 'WH01', name: '主仓库', warehouseType: '主仓库', address: '', manager: '', enabled: true, createdAt: ts, updatedAt: ts },
    { id: seedId('wh', 'WH02'), accountId, code: 'WH02', name: '成品仓库', warehouseType: '成品仓库', address: '', manager: '', enabled: true, createdAt: ts, updatedAt: ts },
  ];

  const categories: Category[] = [
    { id: seedId('cat', 'SP'), accountId, parentId: null, name: '默认类别', codePrefix: 'SP', enabled: true, sortOrder: 1, createdAt: ts, updatedAt: ts },
    { id: seedId('cat', 'XW'), accountId, parentId: null, name: '新类别', codePrefix: 'XW', enabled: true, sortOrder: 2, createdAt: ts, updatedAt: ts },
  ];

  const roles: Role[] = [
    { id: seedId('role', 'admin'), accountId, name: '系统管理员', description: '全部权限', permissions: defaultAdminPermissions(), enabled: true, createdAt: ts, updatedAt: ts },
    { id: seedId('role', 'buyer'), accountId, name: '采购员', description: '入库管理与基础资料查看', permissions: ['menu.home', 'menu.inbound', 'menu.reports', 'action.view', 'action.create', 'action.print', 'action.export'], enabled: true, createdAt: ts, updatedAt: ts },
    { id: seedId('role', 'seller'), accountId, name: '销售员', description: '出库管理与客户资料', permissions: ['menu.home', 'menu.outbound', 'menu.reports', 'action.view', 'action.create', 'action.print', 'action.export'], enabled: true, createdAt: ts, updatedAt: ts },
    { id: seedId('role', 'keeper'), accountId, name: '仓管员', description: '出入库与库存盘点', permissions: ['menu.home', 'menu.inbound', 'menu.outbound', 'menu.stock', 'action.view', 'action.create', 'action.edit', 'action.print', 'action.export'], enabled: true, createdAt: ts, updatedAt: ts },
    { id: seedId('role', 'finance'), accountId, name: '财务员', description: '往来帐款与统计报表', permissions: ['menu.home', 'menu.reports', 'menu.partners', 'action.view', 'action.create', 'action.print', 'action.export'], enabled: true, createdAt: ts, updatedAt: ts },
    { id: seedId('role', 'viewer'), accountId, name: '只读查看', description: '仅查看，不可修改', permissions: ALL_PERMISSIONS.filter((p) => p === 'action.view' || p === 'action.print' || p === 'action.export' || p.startsWith('menu.')), enabled: true, createdAt: ts, updatedAt: ts },
  ];

  const salt = makeSalt();
  const adminRole = roles[0];
  const operators: Operator[] = [
    {
      id: seedId('op', 'admin'),
      accountId,
      username: 'admin',
      displayName: '系统管理员',
      passwordHash: await hashPassword(DEMO_PASSWORD, salt),
      salt,
      roleId: adminRole.id,
      warehouseIds: [],
      enabled: true,
      lastLoginAt: '',
      createdAt: ts,
      updatedAt: ts,
    },
  ];

  const departments: Department[] = [
    { id: seedId('dept', 'BM01'), accountId, code: 'BM01', name: '销售部', manager: '', remark: '', enabled: true, createdAt: ts, updatedAt: ts },
    { id: seedId('dept', 'BM02'), accountId, code: 'BM02', name: '仓储部', manager: '', remark: '', enabled: true, createdAt: ts, updatedAt: ts },
    { id: seedId('dept', 'BM03'), accountId, code: 'BM03', name: '财务部', manager: '', remark: '', enabled: true, createdAt: ts, updatedAt: ts },
  ];

  const partners: Partner[] = [
    {
      id: seedId('partner', 'customer_default'), accountId, kind: 'customer', name: '普通客户', contact: '', phone: '', taxNo: '', bankName: '',
      bankAccount: '', province: '', city: '', district: '', address: '', paymentTermsDays: 0,
      openingReceivableMilli: 0, openingPayableMilli: 0, remark: '', enabled: true, createdAt: ts, updatedAt: ts,
    },
  ];

  // 演示商品：不使用自动编号，避免占用正式流水；正式商品请通过界面新增
  const demoProducts: Product[] = [
    {
      id: seedId('prod', '20000001'), accountId, code: '20000001', name: '库存1', categoryId: categories[0].id,
      warehouseId: warehouses[0].id, shelf: '', unit: '套', spec: '', productPartsNo: '', color: '',
      barcode: '', minStockMilli: 0, costPriceMilli: 0, salePriceMilli: 0, isGift: false,
      disabled: false, privateFlag: false, imageDataUrl: '', batchEnabled: false, defaultBatchNo: '',
      productionDate: '', expiryDate: '', costMethod: 'weighted_average', isKit: false, createdAt: ts, updatedAt: ts,
    },
    {
      id: seedId('prod', '20000002'), accountId, code: '20000002', name: '乌线270g/60', categoryId: categories[0].id,
      warehouseId: warehouses[0].id, shelf: '', unit: '粒', spec: '270g/60', productPartsNo: '', color: '',
      barcode: '', minStockMilli: qtyToMilli(10), costPriceMilli: yuanToMilli(7), salePriceMilli: yuanToMilli(7),
      isGift: false, disabled: false, privateFlag: false, imageDataUrl: '', batchEnabled: false, defaultBatchNo: '',
      productionDate: '', expiryDate: '', costMethod: 'weighted_average', isKit: false, createdAt: ts, updatedAt: ts,
    },
  ];

  await db.transaction(
    'rw',
    [
      db.accountSets, db.warehouses, db.categories, db.roles, db.operators,
      db.departments, db.partners, db.products, db.syncChanges, db.syncMeta,
    ],
    async () => {
      await db.accountSets.put(account);
      await db.warehouses.bulkPut(warehouses);
      await db.categories.bulkPut(categories);
      await db.roles.bulkPut(roles);
      await db.operators.bulkPut(operators);
      await db.departments.bulkPut(departments);
      await db.partners.bulkPut(partners);
      await db.products.bulkPut(demoProducts);

      // 登记同步基线：初始数据必须能推送到局域网主机
      await recordCreate(accountId, 'accountSets', account.id, account as unknown as Record<string, unknown>);
      for (const w of warehouses) {
        await recordCreate(accountId, 'warehouses', w.id, w as unknown as Record<string, unknown>);
      }
      for (const c of categories) {
        await recordCreate(accountId, 'categories', c.id, c as unknown as Record<string, unknown>);
      }
      for (const d of departments) {
        await recordCreate(accountId, 'departments', d.id, d as unknown as Record<string, unknown>);
      }
      for (const p of partners) {
        await recordCreate(accountId, 'partners', p.id, p as unknown as Record<string, unknown>);
      }
      for (const p of demoProducts) {
        await recordCreate(accountId, 'products', p.id, p as unknown as Record<string, unknown>);
      }
    },
  );

  // 预置中文打印模板（通用主模板 + 标题变体 + 报表模板）
  await ensureBuiltInTemplates(accountId);
}
