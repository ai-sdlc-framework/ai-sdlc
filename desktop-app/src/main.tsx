import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './design/tokens.css';
import './design/base.css';
import { App } from './App.js';
import { ErrorBoundary } from './ErrorBoundary.js';
import { installLogging, logInfo } from './logging.js';
import { createServiceStore } from './service.js';
import { readToken } from './token.js';
import { applyTheme, readStoredTheme } from './design/theme.js';
import { restoreZoom } from './zoom.js';
import { TERMINAL_LABEL } from './views/popout/channel.js';
import { TerminalWindow } from './views/popout/TerminalWindow.js';

installLogging();
logInfo('web client started');
applyTheme(readStoredTheme(localStorage));
restoreZoom();
// The terminal window (AISDLC-1652) has no service connection: the app window holds it.
const isTerminalWindow =
  new URLSearchParams(window.location.search).get('window') === TERMINAL_LABEL;
let page = <TerminalWindow />;
if (!isTerminalWindow) {
  const store = createServiceStore({ readToken });
  void store.start();
  page = <App store={store} />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>{page}</ErrorBoundary>
  </StrictMode>,
);
