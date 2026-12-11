import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // /api is served by Cloudflare Pages Functions; in development run `npm run api:dev` (port 8788).
  server: { port: 5173, strictPort: false, proxy: { '/api': 'http://127.0.0.1:8788' } },
  build: {
    // The original Anki decks (~1 MB of card HTML) form one lazily loaded chunk.
    chunkSizeWarningLimit: 1100,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/react') || id.includes('node_modules/scheduler')) return 'react';
          if (id.includes('node_modules/react-router')) return 'router';
          return undefined;
        },
      },
    },
  },
  test: { environment: 'node', include: ['tests/**/*.test.js'] },
});
