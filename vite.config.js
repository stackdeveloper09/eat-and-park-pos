import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: false,
      injectRegister: 'auto',
      includeAssets: [
        'manifest.json',
        'staff-manifest.json',
        'delivery-manifest.json',
        'attendance-manifest.json',
        'vendor-manifest.json',
      ],
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,webp,woff2}'],
        globIgnores: ['**/node_modules/**/*', 'firebase-messaging-sw.js'],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//, /^\/assets\//, /^\/firebase-messaging-sw\.js$/, /^\/event\/?$/, /^\/book-event\/?$/],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
      },
    }),
  ],
  // Rolldown ko bypass karne ke liye experimental/bundler flag
  experimental: {
    // Kuch versions mein rolldown flags ko override karne ke liye build options ka use hota hai
  },
  build: {
    target: 'esnext',
    sourcemap: false,
    minify: 'esbuild',
    manifest: 'vite-manifest.json',
    rollupOptions: {
      output: {
        manualChunks(id) {
          const moduleId = id.replace(/\\/g, '/');
          if (moduleId.includes('/node_modules/react-dom/')
            || moduleId.includes('/node_modules/react/')
            || moduleId.includes('/node_modules/scheduler/')) {
            return 'react-vendor';
          }
          if (moduleId.includes('/node_modules/react-dom/')
            || moduleId.includes('/node_modules/react/')
            || moduleId.includes('/node_modules/scheduler/')) {
            return 'react-vendor';
          }
          if (moduleId.includes('/node_modules/@firebase/firestore/')) {
            return 'firebase-firestore';
          }
          if (moduleId.includes('/node_modules/@firebase/auth/')) {
            return 'firebase-auth';
          }
          if (moduleId.includes('/node_modules/firebase/') || moduleId.includes('/node_modules/@firebase/')) {
            return 'firebase-core';
          }
          if (moduleId.includes('/node_modules/qrcode.react/')) {
            return 'qrcode';
          }
        },
      },
    }
  },
})