import { Box, Button, Typography } from '@mui/material';
import ArrowForwardRoundedIcon from '@mui/icons-material/ArrowForwardRounded';
import type { DocumentType } from '../db/types';

export interface ModuleEntry {
  label: string;
  desc: string;
  docType?: DocumentType;
  action?: string;
  todo?: string;
}

interface Props {
  title: string;
  desc: string;
  entries: ModuleEntry[];
  onOpenDoc: (type: DocumentType) => void;
  onAction: (action: string) => void;
  onNotify: (text: string) => void;
}

/** 模块入口页：列出该模块下的单据与功能（对应参考图 3 / 8 的入口结构） */
export default function ModulePage({ title, desc, entries, onOpenDoc, onAction, onNotify }: Props) {
  return (
    <Box>
      <Box className="mb-5">
        <Typography sx={{ fontSize: 22, fontWeight: 600 }}>{title}</Typography>
        <Typography sx={{ fontSize: 13, color: 'text.secondary', mt: 0.5 }}>{desc}</Typography>
      </Box>
      <Box className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-3">
        {entries.map((entry) => (
          <Box key={entry.label} className="chat-panel p-4 flex items-center justify-between gap-3">
            <Box className="min-w-0">
              <Typography sx={{ fontSize: 14.5, fontWeight: 600 }}>{entry.label}</Typography>
              <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.4 }}>{entry.desc}</Typography>
            </Box>
            <Button
              size="small"
              variant={entry.todo ? 'text' : 'outlined'}
              onClick={() => {
                if (entry.todo) { onNotify(entry.todo); return; }
                if (entry.docType) onOpenDoc(entry.docType);
                else if (entry.action) onAction(entry.action);
              }}
              sx={{ flexShrink: 0 }}
            >
              {entry.todo ? '未开放' : '打开'}
              {!entry.todo && <ArrowForwardRoundedIcon sx={{ fontSize: 15, ml: 0.5 }} />}
            </Button>
          </Box>
        ))}
      </Box>
    </Box>
  );
}
