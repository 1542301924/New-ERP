/**
 * 移动端摄像头 / 图片识别的离线本地逻辑（Q5.3）。
 *
 * 设计取舍（离线优先 Q6.1-D）：
 *  - 条码 / 二维码：优先使用浏览器原生 BarcodeDetector（Android Chrome 内置、完全离线），
 *    从实时摄像头帧或拍摄的图片中提取条码后精确命中本地商品库；
 *  - 商品图片识别：不依赖云端 OCR，拍照后提供本地商品候选确认（按名称/编号/规格打分），
 *    断网照常开单；若图片中带条码则自动跳过人工选择。
 */
import type { Product } from '../db/types';

interface BarcodeDetectorLike {
  detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
}

type BarcodeDetectorCtor = new (options?: { formats?: string[] }) => BarcodeDetectorLike;

const BARCODE_FORMATS = [
  'ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39',
  'itf', 'codabar', 'qr_code', 'data_matrix',
];

function detectorCtor(): BarcodeDetectorCtor | null {
  if (typeof window === 'undefined') return null;
  const ctor = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
  return typeof ctor === 'function' ? ctor : null;
}

/** 当前浏览器是否支持离线条码检测 */
export function isBarcodeDetectionSupported(): boolean {
  return detectorCtor() !== null;
}

/** 从视频帧 / 图片 / 画布中识别条码，返回原始条码值列表 */
export async function detectBarcodes(source: ImageBitmapSource): Promise<string[]> {
  const Ctor = detectorCtor();
  if (!Ctor) return [];
  try {
    const detector = new Ctor({ formats: BARCODE_FORMATS });
    const results = await detector.detect(source);
    return results.map((r) => String(r.rawValue ?? '').trim()).filter(Boolean);
  } catch {
    return [];
  }
}

/** 按编号或条码精确匹配商品 */
export function findExactByCode(products: Product[], code: string): Product | null {
  const key = code.trim().toLowerCase();
  if (!key) return null;
  return products.find((p) =>
    p.barcode.trim().toLowerCase() === key || p.code.trim().toLowerCase() === key,
  ) ?? null;
}

/** 对识别文本 / 搜索词按相关度返回候选商品（离线本地匹配） */
export function findProductsByText(products: Product[], text: string, limit = 20): Product[] {
  const key = text.trim().toLowerCase();
  if (!key) return products.slice(0, limit);
  const scored: Array<{ product: Product; score: number }> = [];
  for (const p of products) {
    const barcode = (p.barcode || '').toLowerCase();
    const code = (p.code || '').toLowerCase();
    const name = (p.name || '').toLowerCase();
    const spec = (p.spec || '').toLowerCase();
    const partsNo = (p.productPartsNo || '').toLowerCase();
    let score = 0;
    if (barcode === key || code === key) score = 100;
    else if (barcode.includes(key) || code.includes(key)) score = 80;
    else if (name.includes(key)) score = name.startsWith(key) ? 70 : 55;
    else if (spec.includes(key) || partsNo.includes(key)) score = 35;
    if (score > 0) scored.push({ product: p, score });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.product.code.localeCompare(b.product.code))
    .slice(0, limit)
    .map((s) => s.product);
}

/** 综合条码与文本给出识别候选：条码命中排最前 */
export function resolveRecognitionCandidates(
  products: Product[],
  barcodes: string[],
  text: string,
  limit = 20,
): Product[] {
  const exact = barcodes
    .map((code) => findExactByCode(products, code))
    .filter((p): p is Product => p !== null);
  const rest = findProductsByText(products, text, limit);
  const seen = new Set<string>();
  return [...exact, ...rest].filter((p) => {
    if (seen.has(p.id)) return false;
    seen.add(p.id);
    return true;
  }).slice(0, limit);
}
