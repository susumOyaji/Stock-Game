import { cloudflare } from '@cloudflare/vite-plugin';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  const enableCloudflare = process.env.EXPRESS_DEV !== '1';
  return {
    plugins: [
      react(),
      tailwindcss(),
      ...(enableCloudflare ? [cloudflare()] : []),
      // Copies src/assets into the client build output so root-relative URLs like
      // "/src/assets/images/..." still resolve in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const srcAssets = path.resolve(__dirname, 'src/assets');
          if (!fs.existsSync(srcAssets)) {
            return;
          }
          const envName = this.environment?.name;
          if (envName && envName !== 'client') {
            return;
          }
          const envOutDir = this.environment?.config?.build?.outDir;
          const candidates = [
            envOutDir ? path.resolve(__dirname, envOutDir) : null,
            path.resolve(__dirname, '.cloudflare/output/v1/workers/default/assets'),
            path.resolve(__dirname, 'dist/client'),
            path.resolve(__dirname, 'dist'),
          ].filter((p): p is string => Boolean(p));

          const targetDir = candidates.find((p) => fs.existsSync(p));
          if (targetDir) {
            fs.cpSync(srcAssets, path.resolve(targetDir, 'src/assets'), {
              recursive: true,
              force: true,
            });
          }
        },
      },
    ],
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
