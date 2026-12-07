import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const nativeBuild = ['android', 'ios', 'windows'].includes(process.env.VITE_FAIRSPLIT_RUNTIME);
const nativePwaRegisterShim = {
  name: 'native-pwa-register-shim',
  enforce: 'pre',
  resolveId(id) {
    return id === 'virtual:pwa-register' ? '\0native-pwa-register' : null;
  },
  load(id) {
    return id === '\0native-pwa-register' ? 'export const registerSW = () => {};' : null;
  },
};

export default defineConfig({
  plugins: [
    react(),
    ...(nativeBuild ? [nativePwaRegisterShim] : []),
    ...(!nativeBuild ? [VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'FairSplit',
        short_name: 'FairSplit',
        description: 'Track shared expenses and settle up with the fewest payments.',
        theme_color: '#0d2823',
        background_color: '#071810',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        icons: [
          {
            src: '/icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        importScripts: ['/push-sw.js'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [
          {
            urlPattern: /^https?:\/\/.*\/api\/.*$/,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'fairsplit-api',
              networkTimeoutSeconds: 4,
              expiration: {
                maxEntries: 100,
                maxAgeSeconds: 60 * 60 * 24,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
        ],
      },
    })] : []),
  ],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true,
      },
    },
  },
});
