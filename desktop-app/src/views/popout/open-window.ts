import { WebviewWindow } from '@tauri-apps/api/webviewWindow';
import { TERMINAL_LABEL } from './channel.js';

/**
 * Opens the terminal window, on top of other windows (AISDLC-1652). Rejects when the core refuses
 * to create it. Needs `core:webview:allow-create-webview-window`.
 */
export function openTerminalWindow(session: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const win = new WebviewWindow(TERMINAL_LABEL, {
      url: `index.html?window=${TERMINAL_LABEL}`,
      title: `${session} - AI-SDLC terminal`,
      width: 900,
      height: 560,
      resizable: true,
      alwaysOnTop: true,
      focus: true,
    });
    void win.once('tauri://created', () => resolve());
    void win.once('tauri://error', (e) => reject(new Error(String(e.payload))));
  });
}
