import { useState } from 'react';
import { Alert, Box, Button, TextField, Typography } from '@mui/material';
import { db } from '../db/database';
import { hashPassword } from '../db/auth';
import { DEMO_PASSWORD } from '../db/seed';
import type { Operator } from '../db/types';
import { CHAT_COLORS } from '../theme';

interface Props {
  onLogin: (operator: Operator) => void;
}

export default function LoginPage({ onLogin }: Props) {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError('');
    const operator = await db.operators.where('username').equals(username.trim()).first();
    if (!operator || !operator.enabled) {
      setError('用户名不存在或已停用');
      return;
    }
    const digest = await hashPassword(password, operator.salt);
    if (digest !== operator.passwordHash) {
      setError('密码不正确');
      return;
    }
    await db.operators.update(operator.id, { lastLoginAt: new Date().toISOString() });
    onLogin(operator);
  }

  return (
    <Box className="min-h-screen flex flex-col items-center justify-center px-4"
      sx={{ bgcolor: 'background.default', color: 'text.primary' }}>
      <Box className="w-full" sx={{ maxWidth: 400 }}>
        <Box className="flex flex-col items-center mb-8">
          <Box sx={{
            width: 44, height: 44, borderRadius: '50%', bgcolor: CHAT_COLORS.accent,
            color: CHAT_COLORS.bg, display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 20, fontWeight: 600, mb: 2.5,
          }}>进</Box>
          <Typography sx={{ fontSize: 27, fontWeight: 600, letterSpacing: '-0.02em' }}>欢迎回来</Typography>
          <Typography sx={{ fontSize: 14, color: 'text.secondary', mt: 1 }}>
            登录进销存与出入库管理系统
          </Typography>
        </Box>

        <Box component="form" onSubmit={handleSubmit} className="chat-panel p-6 space-y-4">
          <TextField label="用户名" fullWidth autoComplete="username" autoFocus
            value={username} onChange={(e) => setUsername(e.target.value)} />
          <TextField label="密码" type="password" fullWidth autoComplete="current-password"
            value={password} onChange={(e) => setPassword(e.target.value)} />
          {error && <Alert severity="error" sx={{ fontSize: 13 }}>{error}</Alert>}
          <Button type="submit" variant="contained" fullWidth sx={{ py: 1.1, mt: 0.5, minHeight: 46 }}>登录</Button>
        </Box>

        <Typography sx={{ fontSize: 12, color: 'text.secondary', textAlign: 'center', mt: 4, lineHeight: 1.8 }}>
          初始化账号 <b style={{ color: CHAT_COLORS.ink }}>admin</b>，演示密码 <b style={{ color: CHAT_COLORS.ink }}>{DEMO_PASSWORD}</b><br />
          离线优先 · 多账套 · 中文打印模板
        </Typography>
      </Box>
    </Box>
  );
}
