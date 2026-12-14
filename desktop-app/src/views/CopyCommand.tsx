import { useState } from 'react';
import { Button } from '../design/index.js';
import styles from './CopyCommand.module.css';

/** A command as a monospace line and a button that copies it. Nothing runs it. */
export function CopyCommand({ command }: { command: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  return (
    <div className={styles.line}>
      <code className={styles.code} data-testid="command">
        {command}
      </code>
      <Button
        variant="ghost"
        onClick={() => {
          const write = navigator.clipboard?.writeText(command);
          if (!write) return setState('failed');
          write.then(
            () => setState('copied'),
            () => setState('failed'),
          );
        }}
      >
        {state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : 'Copy'}
      </Button>
    </div>
  );
}
