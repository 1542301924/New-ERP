import { useMemo, useState } from 'react';
import {
  Box, Button, Chip, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography,
} from '@mui/material';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import TableChartOutlinedIcon from '@mui/icons-material/TableChartOutlined';
import type { DocumentType } from '../db/types';
import {
  PHASE_ONE_DOCS, REPORTS, REPORT_CATEGORIES,
} from '../db/repositories/reports';

interface Props {
  onOpenDoc: (type: DocumentType) => void;
  onOpenReport: (key: string) => void;
}

/** 一期 24 张单据 / 报表清单导航 */
export default function ReportCenterPage({ onOpenDoc, onOpenReport }: Props) {
  const [tab, setTab] = useState(0);

  const docCategories = useMemo(() => {
    const map = new Map<string, typeof PHASE_ONE_DOCS>();
    for (const d of PHASE_ONE_DOCS) {
      const list = map.get(d.分类) ?? [];
      list.push(d);
      map.set(d.分类, list);
    }
    return map;
  }, []);

  const docCount = PHASE_ONE_DOCS.length;
  const reportCount = REPORTS.length;

  return (
    <Box>
      <Box className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <Box>
          <Typography sx={{ fontSize: 22, fontWeight: 600 }}>报表中心</Typography>
          <Typography sx={{ fontSize: 13, color: 'text.secondary', mt: 0.3 }}>
            一期共 {docCount + reportCount} 张：{docCount} 张单据 + {reportCount} 张统计 / 明细报表，均可查看、导出 Excel/CSV 与打印。
          </Typography>
        </Box>
        <Box className="flex gap-2">
          <Button size="small" variant={tab === 0 ? 'contained' : 'outlined'} onClick={() => setTab(0)}>
            单据（{docCount}）
          </Button>
          <Button size="small" variant={tab === 1 ? 'contained' : 'outlined'} onClick={() => setTab(1)}>
            报表（{reportCount}）
          </Button>
        </Box>
      </Box>

      {tab === 0 && (
        <Box className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {REPORT_CATEGORIES.filter((c) => docCategories.has(c)).map((category) => (
            <Box key={category} className="chat-panel p-4">
              <Typography sx={{ fontSize: 15, fontWeight: 600, mb: 2 }}>{category}</Typography>
              <Box className="flex flex-col gap-2">
                {docCategories.get(category)?.map((d) => (
                  <Box key={d.key} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1.5, p: 1.5 }}
                    className="flex items-center gap-2">
                    <DescriptionOutlinedIcon sx={{ fontSize: 19, color: 'text.secondary' }} />
                    <Box className="min-w-0">
                      <Typography sx={{ fontSize: 13.5, fontWeight: 500 }}>{d.名称}</Typography>
                      <Typography noWrap sx={{ fontSize: 11.5, color: 'text.secondary' }}>{d.说明}</Typography>
                    </Box>
                    <Button size="small" variant="text" sx={{ ml: 'auto', whiteSpace: 'nowrap' }}
                      onClick={() => onOpenDoc(d.key as DocumentType)}>开单</Button>
                  </Box>
                ))}
              </Box>
            </Box>
          ))}
        </Box>
      )}

      {tab === 1 && (
        <Box className="chat-panel p-4">
          <TableContainer>
            <Table size="small" sx={{ minWidth: 720 }}>
              <TableHead>
                <TableRow>
                  <TableCell width={70}>序号</TableCell>
                  <TableCell width={130}>分类</TableCell>
                  <TableCell width={170}>报表名称</TableCell>
                  <TableCell>说明</TableCell>
                  <TableCell width={110} align="center">操作</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {REPORTS.map((r, index) => (
                  <TableRow key={r.key} hover>
                    <TableCell sx={{ color: 'text.secondary' }}>{index + 1}</TableCell>
                    <TableCell><Chip size="small" label={r.分类} sx={{ height: 20, fontSize: 11 }} /></TableCell>
                    <TableCell sx={{ fontWeight: 500 }}>
                      <Box className="flex items-center gap-1">
                        <TableChartOutlinedIcon sx={{ fontSize: 16, color: 'text.secondary' }} />
                        {r.名称}
                      </Box>
                    </TableCell>
                    <TableCell sx={{ color: 'text.secondary' }}>{r.说明}</TableCell>
                    <TableCell align="center">
                      <Button size="small" variant="text" sx={{ whiteSpace: 'nowrap' }}
                        onClick={() => onOpenReport(r.key)}>查看报表</Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Box>
      )}
    </Box>
  );
}
