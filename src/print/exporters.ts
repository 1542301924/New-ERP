/** 打印导出：浏览器原生打印 / 另存为 PDF / HTML 文件 / PNG 图片，全部离线可用 */

/** 下载文本文件 */
export function downloadText(content: string, fileName: string, mime = 'text/html;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** 直接打印（通过隐藏 iframe，避免弹窗拦截） */
export function printHtml(html: string): boolean {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument;
  if (!doc) {
    document.body.removeChild(iframe);
    return false;
  }
  doc.open();
  doc.write(html);
  doc.close();
  const win = iframe.contentWindow;
  if (!win) {
    document.body.removeChild(iframe);
    return false;
  }
  win.focus();
  setTimeout(() => {
    try { win.print(); } catch { /* 忽略打印异常 */ }
    setTimeout(() => document.body.removeChild(iframe), 2000);
  }, 120);
  return true;
}

/** 导出 HTML 文件 */
export function exportHtmlFile(html: string, fileName: string): void {
  downloadText(html, fileName.endsWith('.html') ? fileName : `${fileName}.html`);
}

/** 毫米 → 像素（96dpi） */
const MM_TO_PX = 96 / 25.4;

/** HTML 空元素（XML 解析时必须自闭合） */
const VOID_TAGS = [
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
];

/**
 * 把 HTML 片段转成 XML 良构形式：空元素自闭合 + 常见实体替换。
 * foreignObject 内部按 XML 解析，未自闭合的 <col>、<br> 会导致整张图片加载失败。
 */
export function toXmlSafeFragment(fragment: string): string {
  let out = fragment.replace(/&nbsp;/g, '&#160;');
  for (const tag of VOID_TAGS) {
    const re = new RegExp(`<${tag}(\\s[^>]*?)?/?>`, 'gi');
    out = out.replace(re, (_m, attrs: string | undefined) => `<${tag}${attrs ?? ''} />`);
  }
  return out;
}

/** 打印页面尺寸（毫米），用于计算导出图片的画布 */
export interface PngExportOptions {
  /** 纸张尺寸（毫米，宽 × 高），缺省 A4 */
  sizeMm?: { 宽: number; 高: number };
  /** 附加说明，用于错误提示 */
  fileName?: string;
}

/** 在隐藏 iframe 中渲染并量取实际内容高度（用于多联长图） */
function measureRender(html: string): Promise<{ widthPx: number; heightPx: number }> {
  return new Promise((resolve) => {
    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.position = 'fixed';
    iframe.style.left = '-100000px';
    iframe.style.top = '0';
    iframe.style.width = '240mm';
    iframe.style.height = '120mm';
    iframe.style.border = '0';
    iframe.style.visibility = 'hidden';
    document.body.appendChild(iframe);
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      let widthPx = 0;
      let heightPx = 0;
      try {
        const doc = iframe.contentDocument;
        const el = doc?.documentElement;
        widthPx = el?.scrollWidth ?? 0;
        heightPx = el?.scrollHeight ?? 0;
      } catch {
        /* 忽略跨域或解析异常 */
      }
      document.body.removeChild(iframe);
      resolve({ widthPx, heightPx });
    };
    iframe.onload = () => { setTimeout(finish, 80); };
    iframe.srcdoc = html;
    setTimeout(finish, 2500);
  });
}

/** 文本 → Base64（UTF-8 安全） */
function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  bytes.forEach((b) => { binary += String.fromCharCode(b); });
  return btoa(binary);
}

/**
 * 导出 PNG 图片：将打印页转为 SVG（foreignObject）再绘制到画布。
 *
 * 注意：必须用 data: URI 加载 SVG。Chrome 会给 blob: URL 的 SVG 打上
 * foreignObject 标记，绘制到画布后画布被污染，toDataURL 会抛
 * “Tainted canvases may not be exported”。data: URI 无此限制。
 *
 * 全部联次与续页会合并为一张纵向长图；失败时抛出中文错误，调用方提示改用 PDF 导出。
 */
export async function exportPngImage(
  html: string,
  fileName: string,
  options: PngExportOptions = {},
): Promise<void> {
  const sizeMm = options.sizeMm ?? { 宽: 210, 高: 297 };
  const pageWidthPx = Math.round(sizeMm.宽 * MM_TO_PX);
  const pageHeightPx = Math.round(sizeMm.高 * MM_TO_PX);

  const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  const styleMatch = html.match(/<style[^>]*>([\s\S]*?)<\/style>/i);
  const body = bodyMatch ? bodyMatch[1] : html;
  const css = styleMatch ? styleMatch[1] : '';
  const wrapped = toXmlSafeFragment(body);

  // 导出图片时统一白底，并去掉屏幕端的分页留白
  const printCss = `${css}\nhtml,body{background:#fff !important;}\n.sheet{margin:0 auto !important;}`;

  const measured = await measureRender(html);
  const totalHeightPx = Math.max(
    pageHeightPx,
    Math.min(measured.heightPx || 0, pageHeightPx * 30),
  );
  const width = pageWidthPx;
  const height = Math.round(totalHeightPx);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<foreignObject x="0" y="0" width="${width}" height="${height}">
<div xmlns="http://www.w3.org/1999/xhtml" style="background:#fff;margin:0;padding:0">
<style type="text/css">${printCss.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</style>
${wrapped}
</div>
</foreignObject>
</svg>`;

  const svgUrl = `data:image/svg+xml;base64,${toBase64(svg)}`;
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      const timer = setTimeout(() => reject(new Error('图片渲染超时，请改用「导出 PDF」')), 10000);
      img.onload = () => { clearTimeout(timer); resolve(img); };
      img.onerror = () => { clearTimeout(timer); reject(new Error('图片渲染失败，请改用「导出 PDF」')); };
      img.src = svgUrl;
    });
    const scale = 2;
    const canvas = document.createElement('canvas');
    canvas.width = width * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('当前浏览器不支持画布导出，请改用「导出 PDF」');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = fileName.endsWith('.png') ? fileName : `${fileName}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } catch (e) {
    throw new Error(e instanceof Error ? e.message : '图片导出失败，请改用「导出 PDF」');
  }
}

/** 导出 CSV（报表数据用，Excel 可直接打开） */
export function exportCsv(headers: string[], rows: string[][], fileName: string): void {
  const escape = (v: string) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const content = [headers.map(escape).join(','), ...rows.map((r) => r.map(escape).join(','))].join('\r\n');
  downloadText(`\ufeff${content}`, fileName.endsWith('.csv') ? fileName : `${fileName}.csv`, 'text/csv;charset=utf-8');
}
