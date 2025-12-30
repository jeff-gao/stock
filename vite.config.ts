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
      port: 5173,
      strictPort: false, // If 5173 is busy, it will try 5174, but usually 5173 is free
    }
  }
});