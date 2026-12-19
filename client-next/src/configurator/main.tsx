import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/600.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../core/styles/app.css';
import './configurator.css';
import { Configurator } from './Configurator';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Configurator />
  </StrictMode>,
);
