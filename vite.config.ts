import fs from 'node:fs';
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

function excludeInternalAssetsPlugin(): Plugin {
  const cleanInternalDir = (outDir: string) => {
    const target = path.resolve(outDir, 'assets', 'aistudio');
    if (fs.existsSync(target)) {
      fs.rmSync(target, { recursive: true, force: true });
    }
  };
  let resolvedOutDir = path.resolve(import.meta.dirname, 'dist');
  return {
    name: 'exclude-internal-aistudio-assets',
    configResolved(config) {
      resolvedOutDir = path.resolve(config.root, config.build.outDir);
    },
    writeBundle() {
      cleanInternalDir(resolvedOutDir);
    },
    closeBundle() {
      cleanInternalDir(resolvedOutDir);
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      excludeInternalAssetsPlugin(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['favicon.ico', 'favicon-32x32.png', 'favicon-192x192.png', 'apple-touch-icon.png', 'pwa-192x192.png', 'arpilar-logo.png'],
        manifest: {
          id: '/',
          name: 'Arpilar Planner',
          short_name: 'Arpilar',
          description: 'Plataforma integral de organización de eventos para Arpilar.',
          theme_color: '#6B7B65',
          background_color: '#FFFFFF',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,ico,png,svg,woff,woff2}'],
          globIgnores: ['**/assets/aistudio/**', '**/*.map'],
          navigateFallback: null,
          navigateFallbackDenylist: [/^\/api\//, /^\/assets\/aistudio\//],
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          runtimeCaching: [
            {
              urlPattern: ({ request }) => request.mode === 'navigate',
              handler: 'NetworkFirst',
              options: {
                cacheName: 'html-pages',
                networkTimeoutSeconds: 4,
              },
            },
          ],
          maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        },
        devOptions: {
          enabled: false,
        },
      }),
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      hmr: false,
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
