import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { installKeyboard } from './app/keyboard';
import { createSession } from './app/session';
import { App } from './ui/App';
import './ui/styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

const session = createSession();
installKeyboard(window, session.input);
// A reload or closed tab must not leave the trainer held by the old page (it allows one connection).
window.addEventListener('pagehide', session.releaseDevices);

createRoot(root).render(
  <StrictMode>
    <App session={session} />
  </StrictMode>,
);
