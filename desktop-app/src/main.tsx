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

installLogging();
logInfo('web client started');
applyTheme(readStoredTheme(localStorage));
restoreZoom();
const store = createServiceStore({ readToken });
void store.start();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App store={store} />
    </ErrorBoundary>
  </StrictMode>,
);
