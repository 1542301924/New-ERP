import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box, Button, Chip, FormControlLabel, IconButton, Switch, Tooltip, Typography,
} from '@mui/material';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import ContentCopyOutlinedIcon from '@mui/icons-material/ContentCopyOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import DownloadOutlinedIcon from '@mui/icons-material/DownloadOutlined';
import UploadOutlinedIcon from '@mui/icons-material/UploadOutlined';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import RestoreIcon from '@mui/icons-material/Restore';
import StarRoundedIcon from '@mui/icons-material/StarRounded';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import { db } from '../db/database';
import type { Operator, PrintTemplate } from '../db/types';
import {
  deleteTemplate, duplicateTemplate, exportTemplates, importTemplates,
  listTemplates, restoreBuiltInTemplates, saveTemplate, setDefaultTemplate,
} from '../db/repositories/templates';
import { targetName } from '../print/presets';
import { defaultPrintContext, renderPrintHtml } from '../print/render';
import { exportHtmlFile } from '../print/exporters';
import type { PrintRow } from '../print/fields';
import TemplateEditor from '../components/TemplateEditor';

interface Props {
  operator: Operator;
  can: (code: string) => boolean;
  onNotify: (text: string) => void;
}

const DEMO_ROWS: PrintRow[] = [
  { '序号': '1', '商品编号': '20000002', '商品名称': '乌线270g/60', '规格型号': '270g/60', '单位': '粒', '数量': '10', '单价': '7.00', '金额': '70.00', '备注': '' },
  { '序号': '2', '商品编号': '20000003', '商品名称': '青线270g/60', '规格型号': '270g/60', '单位': '粒', '数量': '5', '单价': '7.50', '金额': '37.50', '备注': '加急' },
];

export default function TemplatePage({ operator, can, onNotify }: Props) {
  const accountId = operator.accountId;
  const [templates, setTemplates] = useState<PrintTemplate[]>([]);
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState<PrintTemplate | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [newTargetKey, setNewTargetKey] = useState('sales');
  const [allowEdit, setAllowEdit] = useState(true);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const refresh = useCallback(() => setRevision((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [list, account] = await Promise.all([
        listTemplates(accountId),
        db.accountSets.get(accountId),
      ]);
      if (cancelled) return;
      setTemplates(list);
      setAllowEdit(account?.printTemplateEditable ?? true);
    })();
    return () => { cancelled = true; };
  }, [accountId, revision]);

  const grouped = useMemo(() => {
    const map = new Map<string, PrintTemplate[]>();
    for (const t of templates) {
      const list = map.get(t.targetKey) ?? [];
      list.push(t);
      map.set(t.targetKey, list);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [templates]);

  const canEdit = can('action.editTemplate') && allowEdit;

  async function handleSave(input: { id?: string; name: string; targetKey: string; config: PrintTemplate['config'] }) {
    try {
      const row = await saveTemplate(accountId, { id: input.id || undefined, name: input.name, targetKey: input.targetKey, config: input.config });
      setEditorOpen(false);
      refresh();
      onNotify(row.id !== input.id
        ? '已另存为企业自定义版本，系统内置模板保持不变'
        : '模板已保存');
    } catch (e) {
      onNotify(e instanceof Error ? e.message : '保存失败');
    }
  }

  async function handleDuplicate(id: string) {
    try {
      const row = await duplicateTemplate(id);
      refresh();
      onNotify(`已另存为「${row.name}」，可直接修改`);
    } catch (e) {
      onNotify(e instanceof Error ? e.message : '另存失败');
    }
  }

  async function handleDelete(id: string) {
    try {
      await deleteTemplate(id);
      refresh();
      onNotify('模板已删除');
    } catch (e) {
      onNotify(e instanceof Error ? e.message : '删除失败');
    }
  }

  async function handleSetDefault(id: string) {
    try {
      await setDefaultTemplate(accountId, id);
      refresh();
      onNotify('已设为默认打印模板');
    } catch (e) {
      onNotify(e instanceof Error ? e.message : '设置失败');
    }
  }

  async function handleExport() {
    try {
      const json = await exportTemplates(accountId);
      exportHtmlFile(json, `打印模板导出_${new Date().toISOString().slice(0, 10)}.json`);
      onNotify('模板已导出为 JSON 文件');
    } catch (e) {
      onNotify(e instanceof Error ? e.message : '导出失败');
    }
  }

  async function handleImport(file: File) {
    try {
      const text = await file.text();
      const count = await importTemplates(accountId, text);
      refresh();
      onNotify(`成功导入 ${count} 份模板`);
    } catch (e) {
      onNotify(e instanceof Error ? e.message : '导入失败');
    }
  }

  async function handleRestore() {
    try {
      const count = await restoreBuiltInTemplates(accountId);
      refresh();
      onNotify(`已恢复 ${count} 份系统默认模板`);
    } catch (e) {
      onNotify(e instanceof Error ? e.message : '恢复失败');
    }
  }

  async function toggleAllowEdit(value: boolean) {
    await db.accountSets.update(accountId, { printTemplateEditable: value, updatedAt: new Date().toISOString() });
    setAllowEdit(value);
    onNotify(value ? '已允许所有角色编辑打印模板' : '已关闭普通角色的模板编辑权限');
  }

  async function handlePreview(template: PrintTemplate) {
    const ctx = {
      ...defaultPrintContext(),
      operatorName: '张三', auditorName: '李四', shipperName: '王五',
      bankAccount: '中国银行深圳分行 6222 8888 0000 1111',
      receivedMilli: 500000, previousDebtMilli: 120000,
    };
    const html = renderPrintHtml(template.config, ctx, DEMO_ROWS);
    const win = window.open('', '_blank');
    if (!win) {
      onNotify('浏览器拦截了预览窗口，请允许弹出窗口');
      return;
    }
    win.document.write(html);
    win.document.close();
  }

  return (
    <Box>
      <Box className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <Box>
          <Typography sx={{ fontSize: 22, fontWeight: 600 }}>打印模板中心</Typography>
          <Typography sx={{ fontSize: 13, color: 'text.secondary', mt: 0.3 }}>
            全部配置项均为中文，可视化拖拽排版，也可用中文源码视图直接修改；内置模板可另存为企业专属版本。
          </Typography>
        </Box>
        <Box className="flex flex-wrap items-center gap-2">
          <Button size="small" variant="outlined" startIcon={<DownloadOutlinedIcon />} onClick={handleExport}>导出模板</Button>
          <Button size="small" variant="outlined" startIcon={<UploadOutlinedIcon />} onClick={() => fileRef.current?.click()}>导入模板</Button>
          <Button size="small" variant="outlined" startIcon={<RestoreIcon />} onClick={handleRestore}>恢复默认</Button>
          <Button size="small" variant="contained" startIcon={<AddRoundedIcon />}
            disabled={!canEdit}
            onClick={() => { setEditing(null); setNewTargetKey('sales'); setEditorOpen(true); }}>新建模板</Button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleImport(f);
              e.target.value = '';
            }} />
        </Box>
      </Box>

      <Box className="chat-panel p-3 mb-4">
        <FormControlLabel
          control={<Switch size="small" checked={allowEdit} onChange={(e) => void toggleAllowEdit(e.target.checked)} />}
          label={<Typography sx={{ fontSize: 13 }}>
            允许所有角色编辑打印模板（关闭后仅管理员可改，Q8.5）
          </Typography>}
        />
        {!can('action.editTemplate') && (
          <Typography sx={{ fontSize: 12, color: 'error.main', mt: 0.5 }}>
            当前角色没有「编辑打印模板」权限，仅可预览与打印。
          </Typography>
        )}
      </Box>

      <Box className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {grouped.map(([targetKey, list]) => (
          <Box key={targetKey} className="chat-panel p-4">
            <Box className="flex items-center justify-between mb-2">
              <Typography sx={{ fontSize: 15, fontWeight: 600 }}>{targetName(targetKey)}</Typography>
              <Chip size="small" label={`${list.length} 套模板`} sx={{ height: 22, fontSize: 11 }} />
            </Box>
            <Box className="flex flex-col gap-1.5">
              {list.map((t) => (
                <Box key={t.id} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1.5, p: 1.5 }}>
                  <Box className="flex items-center gap-1.5 flex-wrap">
                    <Typography sx={{ fontSize: 13.5, fontWeight: 500 }}>{t.name}</Typography>
                    {t.isBuiltIn && <Chip size="small" label="内置" sx={{ height: 19, fontSize: 10.5 }} />}
                    {t.isDefault && <Chip size="small" label="默认" sx={{ height: 19, fontSize: 10.5, color: 'primary.main' }} />}
                    <Box className="ml-auto flex items-center gap-0.5">
                      <Tooltip title="预览"><IconButton size="small" onClick={() => void handlePreview(t)}>
                        <VisibilityOutlinedIcon sx={{ fontSize: 17 }} /></IconButton></Tooltip>
                      <Tooltip title={canEdit ? '编辑模板' : '无编辑权限'}>
                        <span>
                          <IconButton size="small" disabled={!canEdit}
                            onClick={() => { setEditing(t); setEditorOpen(true); }}>
                            <EditOutlinedIcon sx={{ fontSize: 17 }} /></IconButton>
                        </span>
                      </Tooltip>
                      <Tooltip title="另存为新模板"><IconButton size="small" onClick={() => void handleDuplicate(t.id)}>
                        <ContentCopyOutlinedIcon sx={{ fontSize: 17 }} /></IconButton></Tooltip>
                      <Tooltip title="设为默认打印模板"><IconButton size="small" onClick={() => void handleSetDefault(t.id)}>
                        <StarRoundedIcon sx={{ fontSize: 17 }} /></IconButton></Tooltip>
                      <Tooltip title={t.isBuiltIn ? '内置模板不可删除' : '删除模板'}>
                        <span>
                          <IconButton size="small" disabled={t.isBuiltIn} onClick={() => void handleDelete(t.id)}>
                            <DeleteOutlineIcon sx={{ fontSize: 17 }} /></IconButton>
                        </span>
                      </Tooltip>
                    </Box>
                  </Box>
                  <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mt: 0.4 }}>
                    {t.config['纸张大小']} · {t.config['纸张方向']} · 联次 {t.config['联次'].length} 份
                    {' · '}{t.config['含售价'] ? '含售价' : '不含售价'}
                    {' · '}明细 {t.config['明细列'].length} 列
                  </Typography>
                </Box>
              ))}
            </Box>
          </Box>
        ))}
        {grouped.length === 0 && (
          <Box className="chat-panel p-8 text-center" sx={{ gridColumn: '1 / -1' }}>
            <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>暂无模板，请点击「恢复默认」载入系统模板。</Typography>
          </Box>
        )}
      </Box>

      <TemplateEditor
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        template={editing}
        defaultTargetKey={newTargetKey}
        accountId={accountId}
        onSaved={handleSave}
        onNotify={onNotify}
      />
    </Box>
  );
}
