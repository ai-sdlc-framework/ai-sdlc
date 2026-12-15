import { invoke } from '@tauri-apps/api/core';

/**
 * Opens the native folder picker (the Tauri dialog plugin): directories only, one folder. Resolves
 * to the chosen folder, or null when the person cancels. The capability grants only the plugin's
 * open permission; the web view gets no file-system access (`allow-read-token` is the only other).
 */
export async function pickFolder(): Promise<string | null> {
  const chosen = await invoke<string | string[] | null>('plugin:dialog|open', {
    options: { directory: true, multiple: false, title: 'Add project' },
  });
  return Array.isArray(chosen) ? (chosen[0] ?? null) : chosen;
}
