import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { usersConfig } from './config';
import { installKeyboard } from './app/keyboard';
import { registerServiceWorker } from './app/serviceWorker';
import { createSession } from './app/session';
import { chosenInThisTab, markChosen } from './app/users';
import { loadFlags } from './app/flags';
import { FIRST_PHASE, sharedMetaPersistence } from './core/onboarding/onboarding';
import { SharedDatabase } from './core/storage/sharedDb';
import { needsUserPicker, UserRegistry } from './core/users/userRegistry';
import { App } from './ui/App';
import { WhoIsRiding } from './ui/components/WhoIsRiding';
import './ui/styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');
const reactRoot = createRoot(root);
registerServiceWorker();

async function boot(): Promise<void> {
  const shared = new SharedDatabase();
  const users = new UserRegistry(shared, usersConfig);
  await users.init();
  const flags = loadFlags();
  // `?tutorial`: run the first-start tutorial again, e.g. to try it out (SPEC §2.3).
  if (flags.tutorial) await sharedMetaPersistence(shared.meta).save(FIRST_PHASE);

  const start = () => {
    markChosen(window.sessionStorage);
    const session = createSession(shared, users, flags);
    installKeyboard(window, session.input);
    // A reload or closed tab must not leave the trainer held by the old page (it allows one connection).
    window.addEventListener('pagehide', session.releaseDevices);
    reactRoot.render(
      <StrictMode>
        <App session={session} />
      </StrictMode>,
    );
  };

  if (!needsUserPicker(users.getSnapshot().users.length, chosenInThisTab(window.sessionStorage))) {
    start();
    return;
  }
  reactRoot.render(
    <StrictMode>
      <WhoIsRiding
        users={users}
        onPick={async (id) => {
          await users.setActive(id);
          start();
        }}
      />
    </StrictMode>,
  );
}

boot().catch((error: unknown) => {
  console.error('Startup failed', error);
  reactRoot.render(<p className="startup-error">Startup failed: {error instanceof Error ? error.message : String(error)}</p>);
});
