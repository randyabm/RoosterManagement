import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    // The API runs on :3001 (npm run dev starts both).
    proxy: { '/api': { target: 'http://localhost:3001' } },
  },
});
