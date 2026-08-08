import { fileURLToPath, URL } from 'node:url';

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * Tailwind 4 is CSS-first: there is no tailwind.config.js anywhere in this repo,
 * on purpose. The theme lives in `src/styles/theme.generated.css`, which is
 * produced from `packages/shared/src/design-tokens.ts` by `pnpm theme:gen`.
 */
export default defineConfig({
  plugins: [react(), tailwindcss()],

  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },

  server: {
    port: 5273,
    // The API does not exist yet; when it does, the data layer flips to
    // VITE_API_MODE=http and every request goes through this one proxy.
    proxy: {
      '/api': {
        target: process.env['VITE_API_ORIGIN'] ?? 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },

  build: {
    target: 'es2023',
    sourcemap: true,
    rollupOptions: {
      output: {
        /**
         * Route chunks come from React.lazy; this splits the vendors that every
         * route needs, so navigating never re-downloads React or motion.
         *
         * Vite 8 runs on rolldown, which only accepts the FUNCTION form of
         * `manualChunks` — the object form fails at build time rather than
         * being ignored, which is how this was caught.
         */
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return undefined;
          if (/[\\/]node_modules[\\/](react|react-dom|react-router|scheduler)[\\/]/.test(id)) {
            return 'react';
          }
          if (/[\\/]node_modules[\\/](motion|framer-motion|motion-dom|motion-utils)[\\/]/.test(id)) {
            return 'motion';
          }
          if (/[\\/]node_modules[\\/]@tanstack[\\/]/.test(id)) return 'query';
          if (/[\\/]node_modules[\\/](i18next|react-i18next)[\\/]/.test(id)) return 'i18n';
          return undefined;
        },
      },
    },
  },
});
