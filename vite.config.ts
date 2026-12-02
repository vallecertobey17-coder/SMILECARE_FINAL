import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// Version stamp shown in Settings so testers can confirm which deploy they are on
const BUILD_ID = `${(process.env.RENDER_GIT_COMMIT || process.env.GITHUB_SHA || 'local').slice(0, 7)} · ${new Date()
  .toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`

export default defineConfig({
  define: { __APP_BUILD__: JSON.stringify(BUILD_ID) },
  plugins: [
    react(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'prompt',
      injectRegister: false,
      manifestFilename: 'manifest.webmanifest',
      includeAssets: [
        'favicon.svg',
        'icons/apple-touch-icon.png',
        'icons/pwa-192x192.png',
        'icons/pwa-512x512.png',
        'icons/pwa-maskable-512x512.png',
        'sounds/smilecare-notify.wav',
        'mascot/*.webp',
        'images/rolling-botika-outreach.webp',
        'images/community-consultation.webp',
        'images/vaccination-drive.webp',
        'images/pharmacy-fefo-dispensing.webp',
      ],
      manifest: {
        name: 'SMILECare — Taytay Rolling Botika',
        short_name: 'SMILECare',
        description:
          'An Integrated Mobile Health Information System with Inventory and Analytics for the Rolling Botika Services of Taytay, Rizal (Municipal Health Office).',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'any',
        theme_color: '#006398',
        background_color: '#F8FAFC',
        categories: ['medical', 'health', 'government'],
        icons: [
          {
            src: '/icons/pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icons/pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icons/pwa-maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
        shortcuts: [
          {
            name: 'My QR ID',
            short_name: 'QR ID',
            description: 'Open your verified Taytay SMILECare QR Health ID Pass',
            url: '/#my-profile',
            icons: [{ src: '/icons/pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
          },
          {
            name: 'Rolling Botika Schedule',
            short_name: 'Schedule',
            description: 'View Rolling Botika barangay stops and medicine availability',
            url: '/#my-schedule',
            icons: [{ src: '/icons/pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
          },
          {
            name: 'E-Pila Queue',
            short_name: 'E-Pila',
            description: 'Join or monitor your live digital E-Pila ticket',
            url: '/#my-booking',
            icons: [{ src: '/icons/pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
          },
        ],
      },
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,svg,png,webp,woff2}'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
      },
      devOptions: {
        enabled: true,
        type: 'module',
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
      },
    },
  },
  preview: {
    port: 4173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
      },
    },
  },
})
