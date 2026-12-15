import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from './cx.js';
import styles from './Shell.module.css';

/** The window: a title bar over a row of panes (project sidebar, menu, content). */
export function AppShell(props: {
  title: ReactNode;
  /** The connection status line. */
  status?: ReactNode;
  /** Controls at the end of the title bar. */
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={styles.shell}>
      <header className={styles.titlebar}>
        <h1 className={styles.title}>{props.title}</h1>
        <div className={styles.status}>{props.status}</div>
        <div className={styles.actions}>{props.actions}</div>
      </header>
      <main className={styles.body}>{props.children}</main>
    </div>
  );
}

/** A narrow column: the project list or the per-project menu. */
export function Sidebar({ className, ...rest }: HTMLAttributes<HTMLElement>) {
  return <aside className={cx(styles.sidebar, className)} {...rest} />;
}

/** The per-project menu: a navigation landmark. */
export function MenuColumn({ className, ...rest }: HTMLAttributes<HTMLElement>) {
  return <nav className={cx(styles.sidebar, styles.menu, className)} {...rest} />;
}

/** The pane that holds the current view. */
export function ContentPane({ className, ...rest }: HTMLAttributes<HTMLElement>) {
  return <section tabIndex={0} className={cx(styles.content, className)} {...rest} />;
}

/** A caption above a group of sidebar entries. */
export function SidebarHeading({ children }: { children: ReactNode }) {
  return <p className={styles.heading}>{children}</p>;
}

/** The connection status line in the title bar. */
export function ConnectionStatus(props: {
  state: 'connecting' | 'connected' | 'problem';
  /** More detail on hover, for example a version. */
  title?: string;
  children: ReactNode;
}) {
  return (
    <p
      className={cx(styles.connection, styles[props.state])}
      role={props.state === 'problem' ? 'alert' : undefined}
      data-state={props.state}
      title={props.title}
    >
      <span className={styles.led} aria-hidden="true" />
      {props.children}
    </p>
  );
}
