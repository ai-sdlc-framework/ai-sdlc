import { Component, type ErrorInfo, type ReactNode } from 'react';
import { ErrorState } from './design/index.js';
import { describe, logError } from './logging.js';

/** Catches an error of the tree below: logs it with its component stack and says so. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    logError(`react error: ${describe(error)}\ncomponent stack:${info.componentStack ?? ''}`);
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <ErrorState>
        Something went wrong and the window cannot be shown. The error was written to the app log.
        Quit and open the app again.
      </ErrorState>
    );
  }
}
