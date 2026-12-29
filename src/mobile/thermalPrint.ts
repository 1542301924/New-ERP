/**
 * 移动端蓝牙热敏打印（Q5.3 端能力）。
 *
 * 通过 Web Bluetooth 连接 BLE 热敏打印机，发送 ESC/POS 指令。
 * 兼容策略：
 *  - Android Chrome / Edge 支持 navigator.bluetooth，可直接连接并打印；
 *  - iOS Safari 等不支持 Web Bluetooth 的平台返回 unsupported，
 *    由调用方降级到打印预览 / 系统打印；
 *  - 用户取消配对返回 cancelled，不弹错误提示。
 *
 * 编码：国产热敏机默认 GBK/GB18030，故使用 TextDecoder('gbk') 反查构建
 * 字符→双字节码表，避免引入额外编码库，离线可用。
 */
import { formatMilliQty, formatMilliYuan } from '../db/money';
import { DOCUMENT_CONFIG } from '../db/repositories/documents';
import { buildDocumentPrintContext } from '../db/repositories/printContext';
import { toChineseAmount } from '../utils/chineseAmount';
import type { PrintContext } from '../print/fields';

export type ThermalPrintReason = 'ok' | 'unsupported' | 'cancelled' | 'error';

export interface ThermalPrintResult {
  ok: boolean;
  reason: ThermalPrintReason;
  message: string;
}

/** 常见 BLE 热敏打印机服务 UUID（按优先级） */
const BLE_SERVICE_UUIDS = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  '0000ff00-0000-1000-8000-00805f9b34fb',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
];
const WRITE_CHAR_UUID = '00002af1-0000-1000-8000-00805f9b34fb';

/** ESC/POS 控制字节 */
const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;
const INIT = [ESC, 0x40];                 // 初始化
const ALIGN_CENTER = [ESC, 0x61, 0x01];   // 居中
const ALIGN_LEFT = [ESC, 0x61, 0x00];     // 左对齐
const FONT_NORMAL = [GS, 0x21, 0x00];     // 正常字号
const FONT_DOUBLE_H = [GS, 0x21, 0x11];   // 倍高倍宽（标题）
const BOLD_ON = [ESC, 0x45, 0x01];
const BOLD_OFF = [ESC, 0x45, 0x00];
const FEED_3 = [ESC, 0x64, 0x03];         // 走纸 3 行
const CUT = [GS, 0x56, 0x42, 0x00];       // 半切

let gbkTable: Map<string, [number, number]> | null = null;

/** 用 TextDecoder('gbk') 反查构建 GBK 双字节码表（仅首次调用时构建） */
function getGbkTable(): Map<string, [number, number]> {
  if (gbkTable) return gbkTable;
  const table = new Map<string, [number, number]>();
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder('gbk', { fatal: true });
  } catch {
    gbkTable = table;
    return table;
  }
  const buf = new Uint8Array(2);
  for (let lead = 0x81; lead <= 0xfe; lead += 1) {
    for (let trail = 0x40; trail <= 0xfe; trail += 1) {
      if (trail === 0x7f) continue;
      buf[0] = lead;
      buf[1] = trail;
      try {
        const text = decoder.decode(buf);
        if (text.length === 1 && !table.has(text)) table.set(text, [lead, trail]);
      } catch {
        // 非合法 GBK 码位
      }
    }
  }
  gbkTable = table;
  return table;
}

/** 把文本编码为热敏机可识别的 GBK 字节流（ASCII 单字节 + 中文双字节） */
export function encodeGbk(text: string): number[] {
  const table = getGbkTable();
  const out: number[] = [];
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x20 && code <= 0x7e) {
      out.push(code);
    } else if (ch === '\n') {
      out.push(LF);
    } else if (ch === '\t') {
      out.push(0x20, 0x20, 0x20, 0x20);
    } else {
      const pair = table.get(ch);
      if (pair) out.push(pair[0], pair[1]);
      else out.push(0x3f); // 不支持的字符（如 emoji）降级为 ?
    }
  }
  return out;
}

/** 居中一行（按中文占 2 格、ASCII 占 1 格计算宽度，58mm 纸约 32 格） */
function centerLine(text: string, width = 32): string {
  const displayWidth = (s: string) => [...s].reduce((n, c) => n + ((c.codePointAt(0) ?? 0) > 0x7f ? 2 : 1), 0);
  const pad = Math.max(0, Math.floor((width - displayWidth(text)) / 2));
  return ' '.repeat(pad) + text;
}

/** 生成 58mm 小票的 ESC/POS 字节序列（纯函数，便于单元测试） */
export function buildEscPosCommands(ctx: PrintContext): Uint8Array {
  const bytes: number[] = [];
  const cmd = (...vals: number[]) => bytes.push(...vals);
  const line = (text: string) => bytes.push(...encodeGbk(`${text}\n`));

  const doc = ctx.doc;
  const title = doc ? DOCUMENT_CONFIG[doc.type]?.title ?? '单据' : '进销存单据';
  const totalMilli = ctx.items.reduce((sum, item) => {
    if (item.isGift) return sum;
    return sum + Math.round((item.priceMilli * item.qtyMilli) / 1000);
  }, 0);

  cmd(...INIT, ...ALIGN_CENTER, ...FONT_DOUBLE_H, ...BOLD_ON);
  line(ctx.account?.companyName || '进销存管理系统');
  cmd(...FONT_NORMAL, ...BOLD_OFF);
  line(title);
  if (doc) line(`单号: ${doc.no}`);

  cmd(...ALIGN_LEFT);
  line('--------------------------------');
  line(`日期: ${doc?.date ?? ''}  仓库: ${ctx.warehouse?.name ?? ''}`);
  if (ctx.partner) line(`${DOCUMENT_CONFIG[doc?.type ?? 'sales']?.partnerLabel ?? '往来'}: ${ctx.partner.name}`);
  line(`制单: ${ctx.operatorName || '-'}`);
  line('--------------------------------');

  ctx.items.forEach((item, index) => {
    const name = item.productName || item.productId;
    const qty = formatMilliQty(item.qtyMilli);
    const price = formatMilliYuan(item.priceMilli);
    const amount = item.isGift ? 0 : Math.round((item.priceMilli * item.qtyMilli) / 1000);
    line(`${index + 1}. ${name}${item.isGift ? '(赠品)' : ''}`);
    line(`   ${qty} x ${price} = ${formatMilliYuan(amount)}`);
  });

  line('--------------------------------');
  cmd(...BOLD_ON);
  line(`合计: ${formatMilliYuan(totalMilli)}`);
  cmd(...BOLD_OFF);
  line(`大写: ${toChineseAmount(totalMilli)}`);
  if (ctx.receivedMilli) line(`已收: ${formatMilliYuan(ctx.receivedMilli)}`);
  if (doc?.remark) line(`备注: ${doc.remark}`);
  cmd(...ALIGN_CENTER);
  line(centerLine('谢谢惠顾'));
  cmd(...FEED_3, ...CUT);

  return Uint8Array.from(bytes);
}

/** 当前浏览器是否支持 Web Bluetooth 热敏打印 */
export function isBluetoothPrintSupported(): boolean {
  if (typeof navigator === 'undefined') return false;
  const bluetooth = (navigator as unknown as { bluetooth?: { requestDevice?: unknown } }).bluetooth;
  return typeof bluetooth?.requestDevice === 'function';
}

interface BleWriteCharacteristic {
  writeValueWithoutResponse?: (value: BufferSource) => Promise<void>;
  writeValue?: (value: BufferSource) => Promise<void>;
}

/** 把 ESC/POS 字节按 20 字节分包写入（兼容默认 MTU 23） */
export async function writeEscPos(characteristic: BleWriteCharacteristic, data: Uint8Array): Promise<void> {
  const CHUNK = 20;
  for (let offset = 0; offset < data.length; offset += CHUNK) {
    const slice = data.slice(offset, offset + CHUNK);
    if (characteristic.writeValueWithoutResponse) {
      await characteristic.writeValueWithoutResponse(slice);
    } else if (characteristic.writeValue) {
      await characteristic.writeValue(slice);
    } else {
      throw new Error('打印机特征值不支持写入');
    }
  }
}

/** 连接蓝牙热敏打印机并打印指定单据 */
export async function printDocumentToThermalPrinter(docId: string): Promise<ThermalPrintResult> {
  if (!isBluetoothPrintSupported()) {
    return { ok: false, reason: 'unsupported', message: '当前浏览器不支持蓝牙打印，请使用打印预览' };
  }
  try {
    const { ctx } = await buildDocumentPrintContext(docId);
    const bytes = buildEscPosCommands(ctx);

    const bluetooth = (navigator as unknown as {
      bluetooth: {
        requestDevice: (opts: unknown) => Promise<{
          gatt?: { connect: () => Promise<{
            getPrimaryService: (service: string) => Promise<{
              getCharacteristic: (char: string) => Promise<BleWriteCharacteristic>;
            }>;
            disconnect: () => void;
          }> };
        }>;
      };
    }).bluetooth;

    let server: Awaited<ReturnType<NonNullable<Awaited<ReturnType<typeof bluetooth.requestDevice>>['gatt']>['connect']>> | undefined;
    try {
      // 优先按已知服务 UUID 过滤，减少用户选择列表
      const device = await bluetooth.requestDevice({
        filters: BLE_SERVICE_UUIDS.map((uuid) => ({ services: [uuid] })),
        optionalServices: BLE_SERVICE_UUIDS,
      });
      if (!device.gatt) throw new Error('设备不支持 GATT');
      server = await device.gatt.connect();
      let characteristic: BleWriteCharacteristic | null = null;
      for (const uuid of BLE_SERVICE_UUIDS) {
        try {
          const service = await server.getPrimaryService(uuid);
          characteristic = await service.getCharacteristic(WRITE_CHAR_UUID);
          break;
        } catch {
          // 尝试下一个服务 UUID
        }
      }
      if (!characteristic) throw new Error('未找到可写打印特征值，请确认打印机为 BLE 热敏模式');
      await writeEscPos(characteristic, bytes);
      return { ok: true, reason: 'ok', message: '已发送到蓝牙热敏打印机' };
    } finally {
      server?.disconnect();
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : '蓝牙打印失败';
    if (/cancel|abort|user/i.test(message)) {
      return { ok: false, reason: 'cancelled', message: '已取消蓝牙打印' };
    }
    return { ok: false, reason: 'error', message };
  }
}
