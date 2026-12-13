import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The client's files ship in the app bundle (Tauri reads `dist`); the service serves none.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 1420, strictPort: true, host: '127.0.0.1' },
  build: { outDir: 'dist', target: 'es2022' },
});
