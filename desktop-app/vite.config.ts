import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The client's files ship in the app bundle (Tauri reads `dist`); the service serves none.
export default defineConfig({
  plugins: [react()],
  // Which build this is, so the app can tell that a newer one is on disk (AISDLC-1768).
  define: {
    __APP_BUILD_STAMP__: JSON.stringify(
      process.env.AI_SDLC_APP_BUILD_STAMP ?? new Date().toISOString(),
    ),
  },
  clearScreen: false,
  server: { port: 1420, strictPort: true, host: '127.0.0.1' },
  build: { outDir: 'dist', target: 'es2022' },
});
