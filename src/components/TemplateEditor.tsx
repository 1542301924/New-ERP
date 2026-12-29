import { useEffect, useMemo, useState } from 'react';
import {
  Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  Divider, FormControlLabel, IconButton, MenuItem, Select, Switch, TextField,
  Tooltip, Typography,
} from '@mui/material';
import DragIndicatorRoundedIcon from '@mui/icons-material/DragIndicatorRounded';
import ArrowUpwardRoundedIcon from '@mui/icons-material/ArrowUpwardRounded';
import ArrowDownwardRoundedIcon from '@mui/icons-material/ArrowDownwardRounded';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import SaveOutlinedIcon from '@mui/icons-material/SaveOutlined';
import CodeOutlinedIcon from '@mui/icons-material/CodeOutlined';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import type { PrintTemplate } from '../db/types';
import type { AlignType, CopyColor, PaperSize, PrintColumn, PrintTemplateConfig } from '../print/config';
import { DETAIL_FIELDS, PRINT_FIELDS, type PrintContext, type PrintRow } from '../print/fields';
import { renderPrintHtml, defaultFieldsFor } from '../print/render';
import { TERMS_LIBRARY, targetName } from '../print/presets';
import { emptyTemplateConfig } from '../db/repositories/templates';

interface Props {
  open: boolean;
  onClose: () => void;
  /** 编辑中的模板（null 表示新建） */
  template: PrintTemplate | null;
  /** 新建时的默认目标 */
  defaultTargetKey: string;
  accountId: string;
  onSaved: (template: PrintTemplate) => void;
  onNotify: (text: string) => void;
}

const PAPER_SIZES: PaperSize[] = ['A4', 'A5', '80mm', '58mm', '自定义'];
const ALIGNMENTS: AlignType[] = ['左对齐', '居中', '右对齐'];
const COPY_COLORS: CopyColor[] = ['白', '红', '蓝', '黄'];

/** 编辑器用的示例数据，便于所见即所得 */
function sampleContext(): PrintContext {
  return {
    items: [],
    operatorName: '张三',
    auditorName: '李四',
    shipperName: '王五',
    driverName: '赵六',
    plateNumber: '粤B12345',
    bankAccount: '中国银行深圳分行 6222 8888 0000 1111',
    receivedMilli: 500000,
    previousDebtMilli: 120000,
    feeMilli: 0,
    pageNo: 1,
    totalPages: 1,
    copyName: '存根',
    extras: { 部门名称: '销售一部' },
  };
}

function sampleRows(): PrintRow[] {
  return [
    { '序号': '1', '商品编号': '20000002', '商品名称': '乌线270g/60', '规格型号': '270g/60', '单位': '粒', '数量': '10', '单价': '7.00', '金额': '70.00', '备注': '' },
    { '序号': '2', '商品编号': '20000003', '商品名称': '青线270g/60', '规格型号': '270g/60', '单位': '粒', '数量': '5', '单价': '7.50', '金额': '37.50', '备注': '加急' },
    { '序号': '3', '商品编号': '20000004', '商品名称': '混线300g/50', '规格型号': '300g/50', '单位': '粒', '数量': '2', '单价': '9.00', '金额': '18.00', '备注': '' },
  ];
}

export default function TemplateEditor({
  open, onClose, template, defaultTargetKey, accountId, onSaved, onNotify,
}: Props) {
  const [config, setConfig] = useState<PrintTemplateConfig | null>(null);
  const [name, setName] = useState('');
  const [mode, setMode] = useState<'visual' | 'source'>('visual');
  const [source, setSource] = useState('');
  const [sourceError, setSourceError] = useState('');
  const [dragIndex, setDragIndex] = useState(-1);
  const [previewZoom, setPreviewZoom] = useState(70);

  useEffect(() => {
    if (!open) return;
    if (template) {
      setConfig(JSON.parse(JSON.stringify(template.config)) as PrintTemplateConfig);
      setName(template.name);
    } else {
      const fresh = emptyTemplateConfig(defaultTargetKey, targetName(defaultTargetKey));
      setConfig(fresh);
      setName(fresh['模板名称']);
    }
    setMode('visual');
    setSourceError('');
  }, [open, template, defaultTargetKey]);

  const sampleCtx = useMemo(() => sampleContext(), []);
  const sampleData = useMemo(() => sampleRows(), []);

  const previewHtml = useMemo(() => {
    if (!config) return '';
    const ctx: PrintContext = {
      ...sampleCtx,
      doc: {
        id: 'demo', accountId, type: 'sales', no: 'XS2612280001', date: '2026-12-28',
        status: 'approved', warehouseId: 'w1', partnerId: 'p1', departmentId: '',
        operatorName: '张三', auditorName: '李四', auditedAt: '',
        receivedAmountMilli: 500000, remark: '样品预览', isOpening: false,
        totalQtyMilli: 17000, totalAmountMilli: 1255000, totalCostMilli: 900000,
        sourceDocId: '', returnedQtyMilli: 0, createdAt: '', updatedAt: '',
      },
    };
    const ctx2: PrintContext = {
      ...ctx,
      extras: { ...ctx.extras, 部门名称: '销售一部' },
    };
    return renderPrintHtml(config, ctx2, sampleData);
  }, [config, sampleCtx, sampleData, accountId]);

  function update<K extends keyof PrintTemplateConfig>(key: K, value: PrintTemplateConfig[K]) {
    setConfig((prev) => (prev ? { ...prev, [key]: value } : prev));
  }

  function moveBlock(index: number, delta: number) {
    setConfig((prev) => {
      if (!prev) return prev;
      const blocks = [...prev['区块']];
      const target = index + delta;
      if (target < 0 || target >= blocks.length) return prev;
      const tmp = blocks[index];
      blocks[index] = blocks[target];
      blocks[target] = tmp;
      return { ...prev, '区块': blocks };
    });
  }

  function dropBlock(targetIndex: number) {
    setConfig((prev) => {
      if (!prev || dragIndex < 0 || dragIndex === targetIndex) return prev;
      const blocks = [...prev['区块']];
      const [moved] = blocks.splice(dragIndex, 1);
      blocks.splice(targetIndex, 0, moved);
      return { ...prev, '区块': blocks };
    });
    setDragIndex(-1);
  }

  function toggleBlockField(blockIndex: number, field: string) {
    setConfig((prev) => {
      if (!prev) return prev;
      const blocks = prev['区块'].map((b, i) => {
        if (i !== blockIndex) return b;
        const current = b['字段'].length > 0 ? b['字段'] : defaultFieldsFor(b['区块']);
        const list = current.includes(field)
          ? current.filter((f) => f !== field)
          : [...current, field];
        return { ...b, '字段': list };
      });
      return { ...prev, '区块': blocks };
    });
  }

  function updateColumn(index: number, patch: Partial<PrintColumn>) {
    setConfig((prev) => {
      if (!prev) return prev;
      const columns = prev['明细列'].map((c, i) => (i === index ? { ...c, ...patch } : c));
      return { ...prev, '明细列': columns };
    });
  }

  function addColumn(field: string) {
    setConfig((prev) => {
      if (!prev) return prev;
      const def = DETAIL_FIELDS.find((f) => f.键 === field);
      const column: PrintColumn = {
        字段: field,
        标题: def?.名称 ?? field,
        宽度: 10,
        对齐: field === '明细.数量' || field === '明细.单价' || field === '明细.金额' ? '右对齐' : '左对齐',
      };
      return { ...prev, '明细列': [...prev['明细列'], column] };
    });
  }

  function moveColumn(index: number, delta: number) {
    setConfig((prev) => {
      if (!prev) return prev;
      const columns = [...prev['明细列']];
      const target = index + delta;
      if (target < 0 || target >= columns.length) return prev;
      const tmp = columns[index];
      columns[index] = columns[target];
      columns[target] = tmp;
      return { ...prev, '明细列': columns };
    });
  }

  function removeColumn(index: number) {
    setConfig((prev) => (prev ? { ...prev, '明细列': prev['明细列'].filter((_, i) => i !== index) } : prev));
  }

  function updateCopy(index: number, patch: Partial<PrintTemplateConfig['联次'][number]>) {
    setConfig((prev) => {
      if (!prev) return prev;
      const copies = prev['联次'].map((c, i) => (i === index ? { ...c, ...patch } : c));
      return { ...prev, '联次': copies };
    });
  }

  function addCopy() {
    setConfig((prev) => (prev ? {
      ...prev,
      '联次': [...prev['联次'], { 名称: `第${prev['联次'].length + 1}联`, 颜色: '白', 打印: true }],
    } : prev));
  }

  function removeCopy(index: number) {
    setConfig((prev) => (prev ? { ...prev, '联次': prev['联次'].filter((_, i) => i !== index) } : prev));
  }

  function applySource() {
    try {
      const parsed = JSON.parse(source) as PrintTemplateConfig;
      if (!parsed || typeof parsed !== 'object') throw new Error('源码格式不正确');
      if (!Array.isArray(parsed['区块'])) throw new Error('缺少「区块」配置');
      setConfig(parsed);
      setSourceError('');
      onNotify('源码已应用到预览');
    } catch (e) {
      setSourceError(e instanceof Error ? e.message : '源码解析失败，请检查 JSON 格式');
    }
  }

  function handleSave() {
    if (!config) return;
    if (!name.trim()) {
      onNotify('请先填写模板名称');
      return;
    }
    onSaved({
      id: template?.id ?? '',
      accountId,
      name: name.trim(),
      targetKey: config['单据类型'],
      config,
      isBuiltIn: false,
      isDefault: template?.isDefault ?? false,
      createdAt: template?.createdAt ?? '',
      updatedAt: '',
    });
  }

  if (!config) return null;

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xl" fullScreen>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
        <Typography sx={{ fontSize: 16, fontWeight: 600 }}>
          {template ? '编辑打印模板' : '新建打印模板'}
        </Typography>
        <TextField size="small" label="模板名称" value={name} onChange={(e) => setName(e.target.value)} sx={{ width: 240 }} />
        <Box className="flex items-center gap-1 ml-auto">
          <Button size="small" variant={mode === 'visual' ? 'contained' : 'text'}
            startIcon={<VisibilityOutlinedIcon />} onClick={() => setMode('visual')}>可视化设计</Button>
          <Button size="small" variant={mode === 'source' ? 'contained' : 'text'}
            startIcon={<CodeOutlinedIcon />} onClick={() => {
              setSource(JSON.stringify(config, null, 2));
              setSourceError('');
              setMode('source');
            }}>中文源码视图</Button>
        </Box>
      </DialogTitle>

      <DialogContent dividers sx={{ bgcolor: 'background.default' }}>
        {mode === 'visual' ? (
          <Box className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            {/* 左：区块拖拽 */}
            <Box className="chat-panel p-3 order-2 lg:order-1"
              sx={{ maxHeight: { xs: 'none', lg: '78vh' }, overflow: 'auto' }}>
              <Typography sx={{ fontSize: 13, fontWeight: 600, mb: 1 }}>版面区块（可拖拽排序）</Typography>
              {config['区块'].map((block, index) => {
                const options = PRINT_FIELDS.filter((f) => f['分区'] === block['区块']);
                const effective = block['字段'].length > 0 ? block['字段'] : defaultFieldsFor(block['区块']);
                return (
                  <Box key={block['区块']}
                    draggable
                    onDragStart={() => setDragIndex(index)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => dropBlock(index)}
                    sx={{
                      border: '1px solid', borderColor: dragIndex === index ? 'primary.main' : 'divider',
                      borderRadius: 1.5, p: 1.2, mb: 1, bgcolor: 'background.paper',
                    }}>
                    <Box className="flex items-center gap-1">
                      <DragIndicatorRoundedIcon sx={{ fontSize: 16, color: 'text.secondary', cursor: 'grab' }} />
                      <Typography sx={{ fontSize: 13, fontWeight: 500, flex: 1 }}>{block['区块']}</Typography>
                      <Tooltip title="上移"><IconButton size="small" onClick={() => moveBlock(index, -1)}>
                        <ArrowUpwardRoundedIcon sx={{ fontSize: 15 }} /></IconButton></Tooltip>
                      <Tooltip title="下移"><IconButton size="small" onClick={() => moveBlock(index, 1)}>
                        <ArrowDownwardRoundedIcon sx={{ fontSize: 15 }} /></IconButton></Tooltip>
                      <Switch size="small" checked={block['可见']}
                        onChange={(e) => setConfig((prev) => (prev ? {
                          ...prev,
                          '区块': prev['区块'].map((b, i) => (i === index ? { ...b, '可见': e.target.checked } : b)),
                        } : prev))} />
                    </Box>
                    {block['区块'] !== '明细表' && options.length > 0 && (
                      <Box className="grid grid-cols-2 gap-x-1 mt-0.8 pl-1.5">
                        {options.map((f) => (
                          <FormControlLabel key={f.键} sx={{ mr: 0 }}
                            control={<Checkbox size="small" checked={effective.includes(f.键)}
                              onChange={() => toggleBlockField(index, f.键)} />}
                            label={<Typography sx={{ fontSize: 11.5, lineHeight: 1.2 }}>{f.名称}</Typography>} />
                        ))}
                      </Box>
                    )}
                    {block['区块'] === '明细表' && (
                      <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mt: 0.6, pl: 2 }}>
                        明细列在右侧「明细列设置」中调整
                      </Typography>
                    )}
                  </Box>
                );
              })}
            </Box>

            {/* 中：预览 */}
            <Box className="chat-panel p-3 order-1 lg:order-2">
              <Box className="flex items-center justify-between mb-1.5">
                <Typography sx={{ fontSize: 13, fontWeight: 600 }}>实时预览</Typography>
                <TextField size="small" select value={previewZoom} onChange={(e) => setPreviewZoom(Number(e.target.value))}
                  sx={{ width: 96 }}>
                  {[50, 60, 70, 80, 90, 100].map((z) => <MenuItem key={z} value={z}>{z}%</MenuItem>)}
                </TextField>
              </Box>
              <Box sx={{ textAlign: 'center', bgcolor: '#e9e9e9', p: 1, borderRadius: 1.5, overflow: 'auto' }}>
                <iframe title="模板预览" srcDoc={previewHtml}
                  style={{
                    width: `${previewZoom}%`, height: '68vh', border: '1px solid rgba(0,0,0,.12)',
                    background: '#fff', transform: `scale(${previewZoom / 100})`, transformOrigin: 'top center',
                  }} />
              </Box>
            </Box>

            {/* 右：参数 */}
            <Box className="chat-panel p-3 order-3" sx={{ maxHeight: { xs: 'none', lg: '78vh' }, overflow: 'auto' }}>
              <Typography sx={{ fontSize: 13, fontWeight: 600, mb: 1 }}>纸张与标题</Typography>
              <Box className="grid grid-cols-2 gap-2">
                <TextField size="small" select label="纸张大小" value={config['纸张大小']}
                  onChange={(e) => update('纸张大小', e.target.value as PaperSize)}>
                  {PAPER_SIZES.map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
                </TextField>
                <TextField size="small" select label="纸张方向" value={config['纸张方向']}
                  onChange={(e) => update('纸张方向', e.target.value as '纵向' | '横向')}>
                  <MenuItem value="纵向">纵向</MenuItem>
                  <MenuItem value="横向">横向</MenuItem>
                </TextField>
                {config['纸张大小'] === '自定义' && (
                  <>
                    <TextField size="small" label="宽度（毫米）" type="number" value={config['自定义宽度毫米']}
                      onChange={(e) => update('自定义宽度毫米', Number(e.target.value))} />
                    <TextField size="small" label="高度（毫米）" type="number" value={config['自定义高度毫米']}
                      onChange={(e) => update('自定义高度毫米', Number(e.target.value))} />
                  </>
                )}
                <TextField size="small" label="上边距" type="number" value={config['页边距毫米']['上']}
                  onChange={(e) => update('页边距毫米', { ...config['页边距毫米'], 上: Number(e.target.value) })} />
                <TextField size="small" label="下边距" type="number" value={config['页边距毫米']['下']}
                  onChange={(e) => update('页边距毫米', { ...config['页边距毫米'], 下: Number(e.target.value) })} />
                <TextField size="small" label="左边距" type="number" value={config['页边距毫米']['左']}
                  onChange={(e) => update('页边距毫米', { ...config['页边距毫米'], 左: Number(e.target.value) })} />
                <TextField size="small" label="右边距" type="number" value={config['页边距毫米']['右']}
                  onChange={(e) => update('页边距毫米', { ...config['页边距毫米'], 右: Number(e.target.value) })} />
                <TextField size="small" label="单据标题文字" value={config['标题文字']}
                  onChange={(e) => update('标题文字', e.target.value)} />
                <TextField size="small" label="标题字号" type="number" value={config['标题字号']}
                  onChange={(e) => update('标题字号', Number(e.target.value))} />
                <TextField size="small" select label="标题对齐" value={config['标题对齐']}
                  onChange={(e) => update('标题对齐', e.target.value as AlignType)}>
                  {ALIGNMENTS.map((a) => <MenuItem key={a} value={a}>{a}</MenuItem>)}
                </TextField>
                <TextField size="small" label="正文字体" value={config['正文字体']}
                  onChange={(e) => update('正文字体', e.target.value)} />
                <TextField size="small" label="正文字号" type="number" value={config['正文字号']}
                  onChange={(e) => update('正文字号', Number(e.target.value))} />
                <TextField size="small" label="表头字号" type="number" value={config['表头字号']}
                  onChange={(e) => update('表头字号', Number(e.target.value))} />
                <TextField size="small" label="明细固定行数" type="number" value={config['明细固定行数']}
                  onChange={(e) => update('明细固定行数', Number(e.target.value))} />
                <TextField size="small" label="打印份数" type="number" value={config['打印份数']}
                  onChange={(e) => update('打印份数', Number(e.target.value))} />
                <TextField size="small" label="水印文字" value={config['水印文字']}
                  onChange={(e) => update('水印文字', e.target.value)} />
              </Box>

              <Divider sx={{ my: 1.5 }} />
              <Typography sx={{ fontSize: 13, fontWeight: 600, mb: 0.8 }}>显示开关</Typography>
              {([
                ['含售价', '显示单价与金额（关闭即「不含售价」版本）'],
                ['显示大写金额', '显示人民币大写合计'],
                ['显示欠款栏', '显示前欠 / 已收 / 未收 / 累计欠款'],
                ['显示收款账户', '显示收款账户信息'],
                ['显示签收盖章区', '显示签收与盖章栏'],
                ['显示条款文字', '显示质量与结算条款'],
                ['明细自动续页', '明细超出后自动续页'],
                ['是否显示表头背景', '明细表头使用底色'],
              ] as Array<[keyof PrintTemplateConfig, string]>).map(([key, label]) => (
                <FormControlLabel key={String(key)} sx={{ display: 'block' }}
                  control={<Switch size="small" checked={Boolean(config[key])}
                    onChange={(e) => update(key, e.target.checked as never)} />}
                  label={<Typography sx={{ fontSize: 12 }}>{label}</Typography>} />
              ))}

              <Divider sx={{ my: 1.5 }} />
              <Typography sx={{ fontSize: 13, fontWeight: 600, mb: 0.8 }}>条款文字</Typography>
              <TextField size="small" fullWidth multiline minRows={4} value={config['条款文字']}
                onChange={(e) => update('条款文字', e.target.value)} />
              <Box className="flex flex-wrap gap-1 mt-1">
                {TERMS_LIBRARY.map((t, i) => (
                  <Chip key={i} size="small" label={`条款 ${i + 1}`} clickable
                    onClick={() => update('条款文字', t)} />
                ))}
              </Box>

              <Divider sx={{ my: 1.5 }} />
              <Typography sx={{ fontSize: 13, fontWeight: 600, mb: 0.8 }}>明细列设置</Typography>
              {config['明细列'].map((col, index) => (
                <Box key={`${col.字段}-${index}`} className="flex items-center gap-1 mb-1">
                  <Select size="small" value={col.字段} sx={{ width: 130, fontSize: 12 }}
                    onChange={(e) => updateColumn(index, { 字段: e.target.value })}>
                    {DETAIL_FIELDS.map((f) => <MenuItem key={f.键} value={f.键} sx={{ fontSize: 12 }}>{f.名称}</MenuItem>)}
                  </Select>
                  <TextField size="small" value={col.标题} sx={{ width: 80 }}
                    onChange={(e) => updateColumn(index, { 标题: e.target.value })} />
                  <TextField size="small" type="number" value={col.宽度} sx={{ width: 62 }}
                    onChange={(e) => updateColumn(index, { 宽度: Number(e.target.value) })} />
                  <Select size="small" value={col.对齐} sx={{ width: 76, fontSize: 12 }}
                    onChange={(e) => updateColumn(index, { 对齐: e.target.value as AlignType })}>
                    {ALIGNMENTS.map((a) => <MenuItem key={a} value={a} sx={{ fontSize: 12 }}>{a}</MenuItem>)}
                  </Select>
                  <Tooltip title="上移"><IconButton size="small" onClick={() => moveColumn(index, -1)}>
                    <ArrowUpwardRoundedIcon sx={{ fontSize: 14 }} /></IconButton></Tooltip>
                  <Tooltip title="下移"><IconButton size="small" onClick={() => moveColumn(index, 1)}>
                    <ArrowDownwardRoundedIcon sx={{ fontSize: 14 }} /></IconButton></Tooltip>
                  <Tooltip title="删除该列"><IconButton size="small" onClick={() => removeColumn(index)}>
                    <DeleteOutlineIcon sx={{ fontSize: 15 }} /></IconButton></Tooltip>
                </Box>
              ))}
              <Box className="flex items-center gap-1 mt-1">
                <Select size="small" value="" displayEmpty sx={{ width: 150, fontSize: 12 }}
                  onChange={(e) => { if (e.target.value) addColumn(e.target.value); }}
                  renderValue={() => '添加列…'}>
                  {DETAIL_FIELDS.map((f) => <MenuItem key={f.键} value={f.键} sx={{ fontSize: 12 }}>{f.名称}</MenuItem>)}
                </Select>
              </Box>

              <Divider sx={{ my: 1.5 }} />
              <Box className="flex items-center justify-between mb: 0.8">
                <Typography sx={{ fontSize: 13, fontWeight: 600 }}>联次设置</Typography>
                <Button size="small" startIcon={<AddRoundedIcon />} onClick={addCopy}>添加联次</Button>
              </Box>
              {config['联次'].map((copy, index) => (
                <Box key={index} className="flex items-center gap-1 mb-1">
                  <TextField size="small" value={copy['名称']} sx={{ width: 90 }}
                    onChange={(e) => updateCopy(index, { 名称: e.target.value })} />
                  <Select size="small" value={copy['颜色']} sx={{ width: 70, fontSize: 12 }}
                    onChange={(e) => updateCopy(index, { 颜色: e.target.value as CopyColor })}>
                    {COPY_COLORS.map((c) => <MenuItem key={c} value={c} sx={{ fontSize: 12 }}>{c}</MenuItem>)}
                  </Select>
                  <FormControlLabel control={<Checkbox size="small" checked={copy['打印']}
                    onChange={(e) => updateCopy(index, { 打印: e.target.checked })} />}
                    label={<Typography sx={{ fontSize: 12 }}>打印</Typography>} />
                  <IconButton size="small" onClick={() => removeCopy(index)}>
                    <DeleteOutlineIcon sx={{ fontSize: 15 }} /></IconButton>
                </Box>
              ))}
            </Box>
          </Box>
        ) : (
          <Box className="grid grid-cols-1 xl:grid-cols-2 gap-3">
            <Box className="chat-panel p-3">
              <Typography sx={{ fontSize: 13, fontWeight: 600, mb: 1 }}>
                中文源码视图（可直接修改后点击「应用到预览」）
              </Typography>
              <TextField fullWidth multiline minRows={26}
                value={source}
                onChange={(e) => setSource(e.target.value)}
                error={!!sourceError}
                helperText={sourceError || '所有键名均为中文，例如「纸张大小」「明细列」「区块」'}
                sx={{ '& .MuiInputBase-root': { fontFamily: 'Consolas, Menlo, monospace', fontSize: 12.5, lineHeight: 1.6 } }}
              />
              <Box className="flex gap-2 mt-2">
                <Button size="small" variant="contained" onClick={applySource}>应用到预览</Button>
                <Button size="small" variant="text" onClick={() => { setSource(JSON.stringify(config, null, 2)); setSourceError(''); }}>
                  放弃修改
                </Button>
              </Box>
            </Box>
            <Box className="chat-panel p-3">
              <Typography sx={{ fontSize: 13, fontWeight: 600, mb: 1 }}>预览</Typography>
              <Box sx={{ textAlign: 'center', bgcolor: '#e9e9e9', p: 1, borderRadius: 1.5, overflow: 'auto' }}>
                <iframe title="源码预览" srcDoc={previewHtml}
                  style={{
                    width: `${previewZoom}%`, height: '68vh', border: '1px solid rgba(0,0,0,.12)',
                    background: '#fff', transform: `scale(${previewZoom / 100})`, transformOrigin: 'top center',
                  }} />
              </Box>
            </Box>
          </Box>
        )}
      </DialogContent>

      <DialogActions>
        <Button onClick={onClose}>关闭</Button>
        <Button variant="contained" startIcon={<SaveOutlinedIcon />} onClick={handleSave}>保存模板</Button>
      </DialogActions>
    </Dialog>
  );
}
