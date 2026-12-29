import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { Product } from '../db/types';
import { findExactByCode, findProductsByText, resolveRecognitionCandidates } from '../mobile/vision';
import { buildEscPosCommands, encodeGbk, writeEscPos } from '../mobile/thermalPrint';
import { defaultPrintContext } from '../print/render';

const ROOT = path.resolve(__dirname, '../..');

function product(id: string, code: string, name: string, barcode = ''): Product {
  return {
    id, accountId: 'acc_default', code, name, barcode,
    categoryId: '', warehouseId: '', shelf: '', unit: '箱', spec: '270g/60',
    productPartsNo: '', color: '', minStockMilli: 0, costPriceMilli: 10000,
    salePriceMilli: 15000, isGift: false, disabled: false, privateFlag: false,
    imageDataUrl: '', batchEnabled: false, defaultBatchNo: '', productionDate: '',
    expiryDate: '', costMethod: 'weighted_average', isKit: false,
    createdAt: '2026-12-28T00:00:00.000Z', updatedAt: '2026-12-28T00:00:00.000Z',
  } as Product;
}

const PRODUCTS = [
  product('p1', 'SP000001', '乌线270g/60', '6901234567890'),
  product('p2', 'SP000002', '棉线A级', '6901234567891'),
  product('p3', 'SP000003', '包装纸箱', ''),
];

describe('P1 移动端离线识别逻辑', () => {
  it('按条码或商品编号精确匹配商品', () => {
    expect(findExactByCode(PRODUCTS, '6901234567890')?.id).toBe('p1');
    expect(findExactByCode(PRODUCTS, 'SP000002')?.id).toBe('p2');
    expect(findExactByCode(PRODUCTS, '  6901234567891  ')?.id).toBe('p2');
    expect(findExactByCode(PRODUCTS, '不存在')).toBeNull();
  });

  it('按名称/编号/规格打分排序，编号精确命中排最前', () => {
    const hits = findProductsByText(PRODUCTS, '线');
    expect(hits.map((p) => p.id)).toEqual(['p1', 'p2']);
    expect(findProductsByText(PRODUCTS, '纸箱').map((p) => p.id)).toEqual(['p3']);
    expect(findProductsByText(PRODUCTS, '270g/60')[0].id).toBe('p1');
    expect(findProductsByText(PRODUCTS, '')).toHaveLength(3);
  });

  it('图片识别候选：条码精确命中排最前且与文本候选去重', () => {
    const hits = resolveRecognitionCandidates(PRODUCTS, ['6901234567891'], '线');
    expect(hits[0].id).toBe('p2');
    expect(new Set(hits.map((p) => p.id)).size).toBe(hits.length);
  });
});

describe('P1 蓝牙热敏 ESC/POS', () => {
  it('GBK 编码：ASCII 单字节、中文双字节（「中」= D6 D0）', () => {
    const ascii = encodeGbk('AB\n');
    expect(ascii).toEqual([0x41, 0x42, 0x0a]);
    expect(encodeGbk('中')).toEqual([0xd6, 0xd0]);
  });

  it('生成小票指令含初始化、中文抬头、合计与切纸', () => {
    const ctx = defaultPrintContext();
    ctx.account = { companyName: '佳顺商行' } as never;
    ctx.doc = {
      id: 'd1', no: 'XS2612290001', date: '2026-12-29', type: 'sales',
      remark: ' TEST ',
    } as never;
    ctx.items = [{
      productName: '乌线', qtyMilli: 2000, priceMilli: 12500,
      isGift: false,
    }] as never;
    const bytes = buildEscPosCommands(ctx);
    // 初始化 ESC @
    expect(bytes[0]).toBe(0x1b);
    expect(bytes[1]).toBe(0x40);
    // 结尾走纸 + 半切 GS V B 0
    expect(Array.from(bytes.slice(-4))).toEqual([0x1d, 0x56, 0x42, 0x00]);
    // 内容含单号（ASCII）与中文（GBK 双字节）
    const text = Buffer.from(bytes).toString('latin1');
    expect(text).toContain('XS2612290001');
    expect(bytes).toContain(0xd6); // 「中」或「乌」等汉字 GBK 首字节
  });

  it('按 20 字节分包写入，且支持 writeValue 降级', async () => {
    const chunks: number[][] = [];
    const writeValueWithoutResponse = vi.fn(async (v: BufferSource) => {
      chunks.push(Array.from(new Uint8Array(v as ArrayBuffer)));
    });
    await writeEscPos({ writeValueWithoutResponse }, Uint8Array.from(Array(45).fill(0x41)));
    expect(chunks.map((c) => c.length)).toEqual([20, 20, 5]);

    const fallback = vi.fn(async () => undefined);
    await writeEscPos({ writeValue: fallback }, Uint8Array.from([1, 2]));
    expect(fallback).toHaveBeenCalledTimes(1);
  });
});

describe('P1 PWA 基础设施', () => {
  it('manifest 包含可安装所需的完整字段与图标', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/manifest.webmanifest'), 'utf-8'));
    expect(manifest.name).toContain('进销存');
    expect(manifest.short_name).toBe('进销存');
    expect(manifest.start_url).toBe('/');
    expect(manifest.display).toBe('standalone');
    expect(manifest.icons.length).toBeGreaterThanOrEqual(2);
    for (const icon of manifest.icons) {
      expect(fs.existsSync(path.join(ROOT, 'public', icon.src.replace(/^\//, '')))).toBe(true);
    }
  });

  it('Service Worker 离线缓存静态资源但绝不缓存同步接口', () => {
    const sw = fs.readFileSync(path.join(ROOT, 'public/sw.js'), 'utf-8');
    expect(sw).toContain('url.pathname.startsWith(\'/api/\')');
    expect(sw).toContain('caches.match(\'/index.html\')');
    expect(sw).toContain('self.clients.claim()');
    expect(sw).toContain('self.skipWaiting()');
  });

  it('index.html 声明移动端视口与安全区、manifest 与图标', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf-8');
    expect(html).toContain('viewport-fit=cover');
    expect(html).toContain('/manifest.webmanifest');
    expect(html).toContain('apple-touch-icon');
    expect(html).toContain('apple-mobile-web-app-capable');
  });
});
