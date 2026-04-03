import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import svgr from 'vite-plugin-svgr';
import path from 'path';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const backendBaseUrl = env.VITE_BACKEND_BASE_URL || 'http://localhost:3004'

  return {
  optimizeDeps: {
    include: ['monaco-editor/esm/vs/editor/editor.api'],
  },

  plugins: [
    react(),
    svgr(),
    tailwindcss(),
  ],

  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },

  define: {
    'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV || 'development'),
    global: 'globalThis',
  },

  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: backendBaseUrl,
        changeOrigin: true,
      },
      '/health': {
        target: backendBaseUrl,
        changeOrigin: true,
      },
    },
  },

  build: {
    outDir: 'dist',
    sourcemap: true,
  },

  cacheDir: 'node_modules/.vite',
  }
});
