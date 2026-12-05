import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    // The web app never talks to CoinGecko directly; it calls apps/api, which holds the key.
    proxy: {
      '/api': 'http://localhost:8787',
    },
  },
});
