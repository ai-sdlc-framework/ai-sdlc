import type { KeyboardEvent } from 'react';
import { bindingById, matchBinding } from '../keys/bindings.js';

/** ⌘↵ (Ctrl+↵ elsewhere) sends the form the focus is in. */
export function submitOnCmdEnter(e: KeyboardEvent<HTMLFormElement>): void {
  if (matchBinding(e)?.id !== bindingById('submit').id) return;
  e.preventDefault();
  e.currentTarget.requestSubmit();
}
