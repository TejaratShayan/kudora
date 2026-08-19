import { fileURLToPath, URL } from 'node:url';

import { createRequire } from 'node:module';

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';


/**
 * Tailwind 4 is CSS-first: there is no tailwind.config.js anywhere in this repo,
 * on purpose. The theme lives in `src/styles/theme.generated.css`, which is
 * produced from `packages/shared/src/design-tokens.ts` by `pnpm theme:gen`.
 */
/**
 * The version in the footer comes from package.json, read at BUILD time.
 *
 * Not from an environment variable: a version that can be set by a ConfigMap is
 * a version that can disagree with the bundle it labels, and the whole point of
 * printing it is that somebody reporting a bug names the build they are looking
 * at. Baked in, it cannot be wrong.
 */
const { version } = createRequire(import.meta.url)('./package.json') as { version: string };

export default defineConfig({
  plugins: [react(), tailwindcss()],

  define: {
    __APP_VERSION__: JSON.stringify(version),
    // Set by CI to the commit it built. Absent locally, which is why the footer
    // renders the version alone rather than an empty separator.
    __APP_COMMIT__: JSON.stringify(process.env['GIT_COMMIT']?.slice(0, 7) ?? ''),
  },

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
