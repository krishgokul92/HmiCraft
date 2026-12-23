import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { ignoreDrops } from '@hmicraft/player';

import { App } from './App';
import { createPlatform } from './platform';
import { installAppTheme } from './state/app-theme';
import { useEditor } from './state/editor-store';
import './styles.css';

installAppTheme();
ignoreDrops(window);
const { platform, sampleRoot } = createPlatform();
// Development only: lets automated checks read editor state from the page.
if (import.meta.env.DEV) {
  Object.assign(window, { __HMICRAFT__: { useEditor, platform } });
}

const container = document.getElementById('root');
if (container === null) throw new Error('Missing #root element');

createRoot(container).render(
  <StrictMode>
    <App platform={platform} sampleRoot={sampleRoot} />
  </StrictMode>,
);
