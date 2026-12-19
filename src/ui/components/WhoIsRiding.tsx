import { useState } from 'react';
import type { UserRegistry } from '../../core/users/userRegistry';
import { UserTiles } from './UserTiles';

/** Start screen with more than one user (SPEC §2.1), so nobody rides or uploads as someone else. */
export function WhoIsRiding({ users, onPick }: { users: UserRegistry; onPick: (id: number) => Promise<void> }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="users-screen">
      <h1 className="users-screen__app">SimpleBikeTrainer</h1>
      <h2>Who's riding?</h2>
      <UserTiles users={users} onPick={(user) => void onPick(user.id).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))} />
      {error && <p className="user-tile__error">{error}</p>}
    </div>
  );
}
