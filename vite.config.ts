import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

// Sürüm damgası (Ayarlar'ın altında): kurulu PWA'nın güncel olup olmadığı
// tek bakışta görünsün. CI'da commit SHA'sı, yerelde 'dev'.
// (process tipi yok — @types/node eklememek için globalThis üzerinden)
const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}
const APP_VERSION = (env.GITHUB_SHA ?? 'dev').slice(0, 7)
const BUILD_TIME = new Date().toISOString()

export default defineConfig({
  base: '/PilotGarage/',
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
    __BUILD_TIME__: JSON.stringify(BUILD_TIME),
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['icons/apple-touch-icon.png'],
      manifest: {
        name: 'PilotGarage',
        short_name: 'PilotGarage',
        description: 'PilotGarage & Arabam.com işletme yönetimi',
        lang: 'tr',
        dir: 'ltr',
        start_url: '/PilotGarage/',
        scope: '/PilotGarage/',
        display: 'standalone',
        orientation: 'portrait',
        theme_color: '#111111',
        background_color: '#ffffff',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: 'icons/icon-512-maskable.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // App shell + fonts precached; Supabase stays network-only (no
        // runtimeCaching on purpose — finance data must never be stale).
        globPatterns: ['**/*.{js,css,html,woff2,png}'],
        // Activation still waits for the user's Güncelle (prompt mode);
        // claiming on activation lets controllerchange drive the reload.
        clientsClaim: true,
        navigateFallback: '/PilotGarage/index.html',
        // Web Push handlers (public/push-sw.js) ride inside the generated SW
        importScripts: ['push-sw.js'],
      },
    }),
  ],
})
