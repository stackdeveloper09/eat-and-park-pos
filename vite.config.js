import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,webp}'],
        navigateFallbackDenylist: [/^\/api/],
      },
      manifest: {
        name: 'Eat & Park POS',
        short_name: 'Eat&Park POS',
        theme_color: '#111111',
        background_color: '#111111',
        display: 'standalone',
        icons: [
          { src: '/icons/customer-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/customer-512.png', sizes: '512x512', type: 'image/png' },
        ],
      },
    }),
  ],
  // Rolldown ko bypass karne ke liye experimental/bundler flag
  experimental: {
    // Kuch versions mein rolldown flags ko override karne ke liye build options ka use hota hai
  },
  build: {
    target: 'esnext',
    sourcemap: true,
    minify: 'esbuild',
    manifest: 'vite-manifest.json',
    rollupOptions: {
      output: {
        manualChunks(id) {
          const moduleId = id.replace(/\\/g, '/');
          if (moduleId.includes('/node_modules/firebase/') || moduleId.includes('/node_modules/@firebase/')) {
            return 'firebase';
          }
        },
      },
    }
  },
})