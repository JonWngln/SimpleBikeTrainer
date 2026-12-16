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

createRoot(root).render(
  <StrictMode>
    <App session={session} />
  </StrictMode>,
);
