import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// 开发时把 /api 转发到本地后端（默认 3000 端口，可用 API_URL 改）
const api = process.env.API_URL ?? 'http://localhost:3000';

export default defineConfig({
  plugins: [react()],
  server: { port: 5174, proxy: { '/api': api } },
  preview: { port: 4174, proxy: { '/api': api } },
});
