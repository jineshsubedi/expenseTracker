import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'ExpenseTracker',
        short_name: 'ReceiptAI',
        description: 'Offline receipt & expense auto-categorizer',
        theme_color: '#0f172a',
        background_color: '#0f172a',
        display: 'standalone',
      },
      workbox: {
        // Keep app shell & ONNX WASM cached; LLM model weights are cached separately by WebLLM
        maximumFileSizeToCacheInBytes: 40 * 1024 * 1024,
      },
    }),
  ],
  worker: {
    format: 'es',
  },
});