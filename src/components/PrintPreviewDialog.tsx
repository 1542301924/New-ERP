import { useEffect, useMemo, useState } from 'react';
import {
  Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, IconButton, MenuItem, TextField, Tooltip, Typography,
} from '@mui/material';
import PrintOutlinedIcon from '@mui/icons-material/PrintOutlined';
import PictureAsPdfOutlinedIcon from '@mui/icons-material/PictureAsPdfOutlined';
import CodeOutlinedIcon from '@mui/icons-material/CodeOutlined';
import ImageOutlinedIcon from '@mui/icons-material/ImageOutlined';
import CloseIcon from '@mui/icons-material/Close';
import type { PrintTemplate } from '../db/types';
import { listTemplatesByTarget } from '../db/repositories/templates';
import type { PrintContext, PrintRow } from '../print/fields';
import { renderPrintHtml } from '../print/render';
import { paperSizeMm } from '../print/config';
import { exportHtmlFile, exportPngImage, printHtml } from '../print/exporters';

interface Props {
  open: boolean;
  onClose: () => void;
  /** 目标单据 / 报表类型 */
  targetKey: string;
  /** 帐套 id（用于读取模板） */
  accountId: string;
  /** 默认模板 id */
  defaultTemplateId?: string;
  /** 打印上下文 */
  context: PrintContext;
  /** 明细行 */
  rows: PrintRow[];
  /** 文件名前缀 */
  fileName: string;
  onNotify: (text: string) => void;
}

const ZOOM_OPTIONS = [60, 80, 100, 125, 150];

export default function PrintPreviewDialog({
  open, onClose, targetKey, accountId, defaultTemplateId, context, rows, fileName, onNotify,
}: Props) {
  const [templates, setTemplates] = useState<PrintTemplate[]>([]);
  const [templateId, setTemplateId] = useState('');
  const [copies, setCopies] = useState<string[]>([]);
  const [zoom, setZoom] = useState(80);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      const list = await listTemplatesByTarget(accountId, targetKey);
      if (cancelled) return;
      setTemplates(list);
      const picked = list.find((t) => t.id === defaultTemplateId) ?? list.find((t) => t.isDefault) ?? list[0];
      setTemplateId(picked?.id ?? '');
      setCopies((picked?.config['联次'] ?? []).filter((c) => c['打印']).map((c) => c['名称']));
    })();
    return () => { cancelled = true; };
  }, [open, targetKey, accountId, defaultTemplateId]);

  const template = useMemo(() => templates.find((t) => t.id === templateId) ?? null, [templates, templateId]);

  /** 实际出纸尺寸（已考虑纸张方向与自定义尺寸） */
  const paperMm = useMemo(() => {
    if (!template) return { 宽: 210, 高: 297 };
    const size = paperSizeMm(template.config);
    return template.config['纸张方向'] === '横向'
      ? { 宽: size.高, 高: size.宽 }
      : { 宽: size.宽, 高: size.高 };
  }, [template]);

  const html = useMemo(() => {
    if (!template) return '';
    return renderPrintHtml(template.config, context, rows, { onlyCopies: copies });
  }, [template, context, rows, copies]);

  function handlePrint() {
    if (!html) return;
    const ok = printHtml(html);
    onNotify(ok ? '已打开打印窗口，可选择打印机或「另存为 PDF」' : '打印失败，请检查浏览器弹窗设置');
  }

  function handlePdf() {
    if (!html) return;
    const ok = printHtml(html);
    onNotify(ok ? '在打印对话框中选择「另存为 PDF」即可导出 PDF' : '打印失败，请检查浏览器弹窗设置');
  }

  async function handleImage() {
    if (!html) return;
    setBusy(true);
    try {
      await exportPngImage(html, fileName, { sizeMm: paperMm });
      onNotify('图片已导出（全部联次合并为一张长图）');
    } catch (e) {
      onNotify(e instanceof Error ? e.message : '图片导出失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
        <Typography sx={{ fontSize: 16, fontWeight: 600 }}>打印预览</Typography>
        <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>
          打印前请核对内容，确认后再出纸
        </Typography>
        <IconButton size="small" onClick={onClose} sx={{ ml: 'auto' }}><CloseIcon fontSize="small" /></IconButton>
      </DialogTitle>
      <DialogContent dividers sx={{ bgcolor: '#f5f5f5' }}>
        <Box className="flex flex-wrap items-center gap-2 mb-3">
          <TextField size="small" select label="打印模板" value={templateId} onChange={(e) => {
            setTemplateId(e.target.value);
            const t = templates.find((x) => x.id === e.target.value);
            setCopies((t?.config['联次'] ?? []).filter((c) => c['打印']).map((c) => c['名称']));
          }} sx={{ minWidth: 260 }}>
            {templates.map((t) => <MenuItem key={t.id} value={t.id}>{t.name}</MenuItem>)}
          </TextField>

          {template && template.config['联次'].length > 1 && (
            <Box className="flex items-center gap-1 flex-wrap">
              <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>联次：</Typography>
              {template.config['联次'].map((c) => (
                <FormControlLabel
                  key={c['名称']}
                  control={<Checkbox size="small" checked={copies.includes(c['名称'])}
                    onChange={(e) => setCopies((prev) => e.target.checked
                      ? [...prev, c['名称']]
                      : prev.filter((n) => n !== c['名称']))} />}
                  label={<Typography sx={{ fontSize: 12 }}>{c['名称']}（{c['颜色']}）</Typography>}
                />
              ))}
            </Box>
          )}

          <TextField size="small" select label="预览缩放" value={zoom} onChange={(e) => setZoom(Number(e.target.value))}
            sx={{ width: 120, ml: 'auto' }}>
            {ZOOM_OPTIONS.map((z) => <MenuItem key={z} value={z}>{z}%</MenuItem>)}
          </TextField>
        </Box>

        {template ? (
          <Box sx={{ textAlign: 'center' }}>
            <iframe
              title="打印预览"
              srcDoc={html}
              style={{
                width: `${Math.min(100, zoom)}%`,
                height: '62vh',
                border: '1px solid rgba(0,0,0,.12)',
                borderRadius: 8,
                background: '#fff',
                transform: `scale(${zoom / 100})`,
                transformOrigin: 'top center',
              }}
            />
          </Box>
        ) : (
          <Box className="chat-panel p-8 text-center">
            <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>
              该单据类型还没有可用模板，请先到「打印模板中心」新建模板。
            </Typography>
          </Box>
        )}
      </DialogContent>
      <DialogActions sx={{ gap: 1 }}>
        <Tooltip title="导出为 HTML 文件，可离线打开与转发">
          <Button size="small" variant="text" startIcon={<CodeOutlinedIcon />}
            onClick={() => {
              if (!html) return;
              exportHtmlFile(html, fileName);
              onNotify('HTML 文件已导出');
            }}>导出 HTML</Button>
        </Tooltip>
        <Tooltip title="导出 PNG 长图，全部联次与续页合并为一张图片">
          <Button size="small" variant="text" startIcon={<ImageOutlinedIcon />} disabled={busy || !html}
            onClick={handleImage}>{busy ? '导出中…' : '导出图片'}</Button>
        </Tooltip>
        <Button size="small" variant="outlined" startIcon={<PictureAsPdfOutlinedIcon />} disabled={!html}
          onClick={handlePdf}>导出 PDF</Button>
        <Button size="small" variant="contained" startIcon={<PrintOutlinedIcon />} disabled={!html}
          onClick={handlePrint}>打印</Button>
      </DialogActions>
    </Dialog>
  );
}
