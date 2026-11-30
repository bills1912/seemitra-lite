import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/** Nomor versi = "version" di ./package.json (satu-satunya tempat mengubah versi). */
const VERSI: string = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: { __VERSI__: JSON.stringify(VERSI) },
  server: { proxy: { '/api': 'http://localhost:3000' } },
  build: { chunkSizeWarningLimit: 900 },
});
