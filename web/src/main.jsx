import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { reloadForStaleChunk } from './services/chunkRecovery.js';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/layout.css';
import './styles/content.css';
import './styles/hljs.css';
import './styles/search.css';
import './styles/pages.css';
import './styles/sync.css';
import './styles/toolkit.css';
import './styles/supplementary.css';
import './styles/features.css';

// Vite raises this when a code chunk (or its CSS) can't be loaded — typically after a deploy.
window.addEventListener('vite:preloadError', (event) => {
  if (reloadForStaleChunk(event.payload)) event.preventDefault();
});

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
