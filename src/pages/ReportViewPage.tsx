import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box, Button, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography,
} from '@mui/material';
import PrintOutlinedIcon from '@mui/icons-material/PrintOutlined';
import DownloadOutlinedIcon from '@mui/icons-material/DownloadOutlined';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import type { Operator } from '../db/types';
import { getReport, loadReportData, rowsToPrintRows } from '../db/repositories/reports';
import { defaultPrintContext } from '../print/render';
import { exportCsv } from '../print/exporters';
import PrintPreviewDialog from '../components/PrintPreviewDialog';

interface Props {
  reportKey: string;
  operator: Operator;
  onNotify: (text: string) => void;
  onBack: () => void;
}

export default function ReportViewPage({ reportKey, operator, onNotify, onBack }: Props) {
  const def = getReport(reportKey);
  const [rows, setRows] = useState<string[][]>([]);
  const [revision, setRevision] = useState(0);
  const [preview, setPreview] = useState(false);

  const refresh = useCallback(() => setRevision((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!def) return;
      const data = await loadReportData(operator.accountId);
      if (cancelled) return;
      setRows(def.取行(data));
    })();
    return () => { cancelled = true; };
  }, [def, operator.accountId, revision]);

  const printRows = useMemo(() => {
    if (!def) return [];
    return rowsToPrintRows(def.表头, rows);
  }, [def, rows]);

  if (!def) {
    return (
      <Box className="chat-panel p-8 text-center">
        <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>报表不存在</Typography>
      </Box>
    );
  }

  const totalRow = rows.length;

  return (
    <Box>
      <Box className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <Box className="flex items-center gap-2">
          <Button size="small" variant="text" startIcon={<ArrowBackRoundedIcon />} onClick={onBack}>返回</Button>
          <Box>
            <Typography sx={{ fontSize: 21, fontWeight: 600 }}>{def.名称}</Typography>
            <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mt: 0.2 }}>{def.说明} · 共 {totalRow} 行</Typography>
          </Box>
        </Box>
        <Box className="flex flex-wrap items-center gap-2">
          <Button size="small" variant="text" startIcon={<RefreshRoundedIcon />} onClick={refresh}>刷新</Button>
          <Button size="small" variant="outlined" startIcon={<DownloadOutlinedIcon />}
            onClick={() => {
              exportCsv(def.表头, rows, `${def.名称}_${new Date().toISOString().slice(0, 10)}`);
              onNotify('报表已导出为 CSV，可直接用 Excel 打开');
            }}>导出 Excel/CSV</Button>
          <Button size="small" variant="contained" startIcon={<PrintOutlinedIcon />} onClick={() => setPreview(true)}>
            打印 / 预览
          </Button>
        </Box>
      </Box>

      <Box className="chat-panel p-4">
        <TableContainer>
          <Table size="small" sx={{ minWidth: 720 }}>
            <TableHead>
              <TableRow>
                <TableCell width={46}>序号</TableCell>
                {def.表头.map((h) => <TableCell key={h} align={h.includes('金额') || h.includes('数量') || h.includes('成本') || h.includes('毛利') ? 'right' : 'left'}>{h}</TableCell>)}
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((cells, index) => (
                <TableRow key={index} hover>
                  <TableCell sx={{ color: 'text.secondary' }}>{index + 1}</TableCell>
                  {cells.map((cell, ci) => (
                    <TableCell key={ci}
                      align={def.表头[ci].includes('金额') || def.表头[ci].includes('数量') || def.表头[ci].includes('成本') || def.表头[ci].includes('毛利') ? 'right' : 'left'}>
                      {cell}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
              {rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={def.表头.length + 1} align="center" sx={{ py: 6, color: 'text.secondary' }}>
                    暂无数据
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
      </Box>

      <PrintPreviewDialog
        open={preview}
        onClose={() => setPreview(false)}
        targetKey={reportKey}
        accountId={operator.accountId}
        context={{ ...defaultPrintContext(), operatorName: operator.displayName }}
        rows={printRows}
        fileName={`${def.名称}_${new Date().toISOString().slice(0, 10)}`}
        onNotify={onNotify}
      />
    </Box>
  );
}
