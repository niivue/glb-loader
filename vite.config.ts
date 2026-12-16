import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  server: { open: true },
  build: { outDir: 'dist-demo' }, // dist holds the library
})
