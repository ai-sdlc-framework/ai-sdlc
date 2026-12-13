import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './design/tokens.css';
import './design/base.css';
import { App } from './App.js';
import { createServiceStore } from './service.js';
import { readToken } from './token.js';
import { applyTheme, readStoredTheme } from './design/theme.js';

applyTheme(readStoredTheme(localStorage));
const store = createServiceStore({ readToken });
void store.start();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App store={store} />
  </StrictMode>,
);
