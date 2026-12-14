import type { ReactNode } from 'react';
import * as RadixDialog from '@radix-ui/react-dialog';
import * as RadixDropdown from '@radix-ui/react-dropdown-menu';
import * as RadixTooltip from '@radix-ui/react-tooltip';
import { Button } from './Button.js';
import styles from './Overlays.module.css';

/**
 * Overlays are Radix primitives: focus is trapped and restored, Escape closes, and arrow keys move
 * through a menu. They are drawn with the tokens only.
 */

export function Dialog(props: {
  /** Absent when the dialog is opened and closed through `open`. */
  trigger?: ReactNode;
  title: string;
  description?: string;
  children?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Where the dialog is drawn; the gallery passes its own frame, the app uses the body. */
  container?: HTMLElement | null;
  /** Called as the dialog closes, to place focus; without a trigger Radix places it nowhere. */
  onCloseAutoFocus?: (event: Event) => void;
  /**
   * The buttons of the dialog, replacing the default Close. The primary action goes last, so it
   * is the rightmost, with Cancel to its left.
   */
  actions?: ReactNode;
}) {
  return (
    <RadixDialog.Root open={props.open} onOpenChange={props.onOpenChange}>
      {props.trigger && <RadixDialog.Trigger asChild>{props.trigger}</RadixDialog.Trigger>}
      <RadixDialog.Portal container={props.container ?? undefined}>
        <RadixDialog.Overlay className={styles.scrim} />
        <RadixDialog.Content className={styles.dialog} onCloseAutoFocus={props.onCloseAutoFocus}>
          <RadixDialog.Title className={styles.dialogTitle}>{props.title}</RadixDialog.Title>
          <RadixDialog.Description className={styles.description}>
            {props.description ?? props.title}
          </RadixDialog.Description>
          <div className={styles.dialogBody}>{props.children}</div>
          <div className={styles.dialogActions}>
            {props.actions ?? (
              <RadixDialog.Close asChild>
                <Button>Close</Button>
              </RadixDialog.Close>
            )}
          </div>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

/** A short hint on hover and on keyboard focus. */
export function Tooltip(props: { content: string; children: ReactNode }) {
  return (
    <RadixTooltip.Provider delayDuration={300}>
      <RadixTooltip.Root>
        <RadixTooltip.Trigger asChild>{props.children}</RadixTooltip.Trigger>
        <RadixTooltip.Portal>
          <RadixTooltip.Content className={styles.tooltip} sideOffset={4}>
            {props.content}
          </RadixTooltip.Content>
        </RadixTooltip.Portal>
      </RadixTooltip.Root>
    </RadixTooltip.Provider>
  );
}

export interface MenuChoice {
  value: string;
  label: string;
}

/** A menu of exclusive choices (a radio group): the current one is checked. */
export function ChoiceMenu(props: {
  trigger: ReactNode;
  label: string;
  choices: readonly MenuChoice[];
  value: string;
  onValueChange: (value: string) => void;
}) {
  return (
    <RadixDropdown.Root>
      <RadixDropdown.Trigger asChild>{props.trigger}</RadixDropdown.Trigger>
      <RadixDropdown.Portal>
        <RadixDropdown.Content
          className={styles.menu}
          align="end"
          sideOffset={4}
          aria-label={props.label}
        >
          <RadixDropdown.RadioGroup value={props.value} onValueChange={props.onValueChange}>
            {props.choices.map((c) => (
              <RadixDropdown.RadioItem key={c.value} value={c.value} className={styles.menuItem}>
                <RadixDropdown.ItemIndicator className={styles.check} />
                {c.label}
              </RadixDropdown.RadioItem>
            ))}
          </RadixDropdown.RadioGroup>
        </RadixDropdown.Content>
      </RadixDropdown.Portal>
    </RadixDropdown.Root>
  );
}

export interface MenuAction {
  key: string;
  label: string;
  onSelect: () => void;
  danger?: boolean;
}

/** A menu of actions. */
export function ActionMenu(props: { trigger: ReactNode; label: string; actions: MenuAction[] }) {
  return (
    <RadixDropdown.Root>
      <RadixDropdown.Trigger asChild>{props.trigger}</RadixDropdown.Trigger>
      <RadixDropdown.Portal>
        <RadixDropdown.Content
          className={styles.menu}
          align="end"
          sideOffset={4}
          aria-label={props.label}
        >
          {props.actions.map((a) => (
            <RadixDropdown.Item
              key={a.key}
              className={styles.menuItem}
              data-danger={a.danger ? 'true' : undefined}
              onSelect={a.onSelect}
            >
              {a.label}
            </RadixDropdown.Item>
          ))}
        </RadixDropdown.Content>
      </RadixDropdown.Portal>
    </RadixDropdown.Root>
  );
}
