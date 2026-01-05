import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import ibkrPlugin from './vite.ibkr.plugin';

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  // Load all env vars from .env files into a separate object
  // The '' prefix loads all variables regardless of the VITE_ prefix.
  const env = loadEnv(mode, process.cwd(), '');

  return {
    plugins: [react(), ibkrPlugin({ env })],
    server: {
      host: true, // 允许通过 IP 访问 (如 http://192.168.1.x:5173)
      port: 5173, // 固定端口
      strictPort: true, // 如果端口被占用，直接报错而不是尝试下一个端口 (确保地址固定)
      open: true, // 启动时自动打开浏览器
    }
  }
});