import '@fontsource-variable/archivo/wdth.css';
import '@fontsource/fragment-mono/latin-400.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { browserStorage, preferredLanguage } from './i18n';
import './styles.css';

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root element');

createRoot(container).render(
  <StrictMode>
    <App
      initialLanguage={preferredLanguage(browserStorage(), navigator.language)}
      initialSearch={window.location.search}
    />
  </StrictMode>,
);
