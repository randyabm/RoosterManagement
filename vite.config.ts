import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: Number(process.env.WEB_PORT ?? 5173),
    host: process.env.WEB_HOST,
    strictPort: true,
    // The API runs on :3001 (npm run dev starts both).
    proxy: { '/api': { target: `http://localhost:${process.env.API_PORT ?? 3001}` } },
  },
});
