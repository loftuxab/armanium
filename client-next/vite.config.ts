import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

// pdf.js fetches cMaps, standard fonts, wasm decoders and ICC profiles on demand and builds the
// file names itself, so they are copied unchanged into a folder named by the pdf.js version
// (the long-lived cache on assets/ stays correct). In dev they come from node_modules
// (see src/core/preview/pdfjs.ts).
const pdfjsDir = fileURLToPath(new URL('./node_modules/pdfjs-dist/', import.meta.url));
const pdfjsVersion = JSON.parse(readFileSync(pdfjsDir + 'package.json', 'utf8')).version;

function pdfjsAssets(): Plugin {
  return {
    name: 'pdfjs-assets',
    apply: 'build',
    generateBundle() {
      for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
        for (const file of readdirSync(pdfjsDir + dir)) {
          this.emitFile({
            type: 'asset',
            fileName: `assets/pdfjs-${pdfjsVersion}/${dir}/${file}`,
            source: readFileSync(`${pdfjsDir}${dir}/${file}`),
          });
        }
      }
    },
  };
}

// The dev proxy keeps everything same-origin; in production the web server in
// the container proxies /repository the same way.
export default defineConfig({
  // Relative paths in the build: the base path is set at runtime by <base href> in index.html.
  base: './',
  plugins: [react(), pdfjsAssets()],
  optimizeDeps: {
    include: ['@alfresco/js-api'],
  },
  build: {
    rolldownOptions: {
      output: {
        // The pdf.js worker is a .mjs file; nginx's mime.types does not know .mjs and would serve
        // it as octet-stream, which module workers refuse. Renamed to .js it gets a JavaScript type.
        assetFileNames: (info) =>
          info.names[0]?.endsWith('.mjs') ? 'assets/[name]-[hash].js' : 'assets/[name]-[hash][extname]',
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/repository': {
        target: 'http://localhost:8080',
        rewrite: (path) => path.replace(/^\/repository/, '/alfresco'),
        changeOrigin: true,
        // As nginx.conf.template: a 401 with a challenge would open the browser's own login dialog.
        configure: (proxy) => proxy.on('proxyRes', (res) => delete res.headers['www-authenticate']),
      },
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
