import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'SOUL_');
  return {
    plugins: [react(), tailwindcss()],
    server: { proxy: { '/api/v1': { target: env.SOUL_API_PROXY || 'http://127.0.0.1:8000', ws: true } } },
  };
});
