/**
 * Production build of the API server: one ESM file, apps/api/dist/server.js, run with plain `node`
 * (root `npm start`). Core is bundled into it, since core exports its TypeScript source; express stays
 * an import from node_modules. Named apart from vite.config.ts so Vitest does not load it as the
 * project's test config.
 */
import { defineConfig } from 'vite';

export default defineConfig({
  // The server reads this to serve the web build; under tsx (dev) it is not defined.
  define: { __TOKEN_GUARD_PRODUCTION__: 'true' },
  ssr: { noExternal: ['@token-guard/core'] },
  build: {
    ssr: 'src/server.ts',
    outDir: 'dist',
    emptyOutDir: true,
    target: 'node22',
    sourcemap: false,
    minify: false,
    rollupOptions: { output: { entryFileNames: 'server.js' } },
  },
});
