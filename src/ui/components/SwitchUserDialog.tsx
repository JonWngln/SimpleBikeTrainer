import { useEffect, useState } from 'react';
import { switchUser } from '../../app/users';
import type { UserRegistry } from '../../core/users/userRegistry';
import { Icon } from './Icon';
import { UserTiles } from './UserTiles';

/** "Switch user" from the profile overlay (SPEC §2.1): pick, add, rename or delete users. */
export function SwitchUserDialog({ users, canSwitch, onClose }: { users: UserRegistry; canSwitch: boolean; onClose: () => void }) {
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="users-dialog">
      <div className="users-dialog__scrim" onClick={onClose} />
      <section className="users-dialog__panel" role="dialog" aria-label="Switch user">
        <header>
          <h2>Switch user</h2>
          <button type="button" className="users-dialog__close" aria-label="Close" onClick={onClose}>
            <Icon name="close" />
          </button>
        </header>
        <UserTiles
          users={users}
          manage
          pickDisabledReason={canSwitch ? null : 'Stop the ride to switch users.'}
          onPick={(user) => {
            if (user.id === users.getSnapshot().activeId) onClose();
            else void switchUser(users, user.id).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
          }}
        />
        {!canSwitch && <p className="routes__hint">Stop the ride to switch users.</p>}
        {error && <p className="user-tile__error">{error}</p>}
      </section>
    </div>
  );
}
