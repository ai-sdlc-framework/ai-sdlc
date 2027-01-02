/** The desktop notification shared by the watchdog, the tick, reconcile and the webhook health check. */

import type { CommandResult, CommandRunner } from './types.js';

/** One desktop notification through the platform's notifier, and nothing else. */
export function desktopNotice(
  run: CommandRunner,
  message: string,
  platform: NodeJS.Platform = process.platform,
  title = 'ai-sdlc dispatch stall',
): CommandResult {
  if (platform === 'darwin') {
    return run('osascript', [
      '-e',
      `display notification ${JSON.stringify(message)} with title ${JSON.stringify(title)}`,
    ]);
  }
  return run('notify-send', [title, message]);
}
