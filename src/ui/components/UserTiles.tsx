import { useState, type FormEvent } from 'react';
import { usersConfig } from '../../config';
import { initialsOf, type User, type UserRegistry } from '../../core/users/userRegistry';
import { useStore } from '../hooks';
import { Icon } from './Icon';

/**
 * One tile per user plus a "+" tile that creates one (SPEC §2.1). With `manage`, tiles can be
 * renamed and other users deleted; picking is then optional (e.g. disabled during a ride).
 */
export function UserTiles({
  users,
  onPick,
  manage = false,
  pickDisabledReason = null,
}: {
  users: UserRegistry;
  onPick: (user: User) => void;
  manage?: boolean;
  pickDisabledReason?: string | null;
}) {
  const { users: list, activeId } = useStore(users);
  const [editingId, setEditingId] = useState<number | 'new' | null>(null);

  return (
    <ul className="user-tiles">
      {list.map((user) =>
        editingId === user.id ? (
          <li key={user.id}>
            <NameForm
              initial={user.name}
              submitLabel="Save"
              onSubmit={(name) => users.rename(user.id, name)}
              onDone={() => setEditingId(null)}
              onDelete={
                user.id === activeId
                  ? undefined
                  : async () => {
                      if (!window.confirm(`Delete ${user.name} with all their rides, workouts and settings? This cannot be undone.`)) return false;
                      await users.remove(user.id);
                      return true;
                    }
              }
            />
          </li>
        ) : (
          <li key={user.id} className="user-tile">
            <button
              type="button"
              className={`user-tile__pick${manage && user.id === activeId ? ' user-tile__pick--active' : ''}`}
              disabled={pickDisabledReason !== null && user.id !== activeId}
              title={pickDisabledReason ?? undefined}
              onClick={() => onPick(user)}
            >
              <span className="user-avatar user-avatar--large">{initialsOf(user.name)}</span>
              <span className="user-tile__name">{user.name}</span>
              {manage && user.id === activeId && <span className="user-tile__note">Active</span>}
            </button>
            {manage && (
              <button type="button" className="user-tile__edit" onClick={() => setEditingId(user.id)}>
                Edit
              </button>
            )}
          </li>
        ),
      )}
      <li>
        {editingId === 'new' ? (
          <NameForm initial="" submitLabel="Add" onSubmit={(name) => users.create(name)} onDone={() => setEditingId(null)} />
        ) : (
          <button type="button" className="user-tile__pick user-tile__add" aria-label="Add user" onClick={() => setEditingId('new')}>
            <span className="user-avatar user-avatar--large">
              <Icon name="plus" size={22} />
            </span>
            <span className="user-tile__name">Add user</span>
          </button>
        )}
      </li>
    </ul>
  );
}

function NameForm({
  initial,
  submitLabel,
  onSubmit,
  onDone,
  onDelete,
}: {
  initial: string;
  submitLabel: string;
  onSubmit: (name: string) => Promise<unknown>;
  onDone: () => void;
  /** Resolves to false if the user cancelled. */
  onDelete?: (() => Promise<boolean>) | undefined;
}) {
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (action: () => Promise<boolean>) => {
    setBusy(true);
    try {
      if (await action()) onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await onSubmit(name);
      return true;
    });
  };

  return (
    <form className="user-tile user-tile__form" onSubmit={submit}>
      <span className="user-avatar user-avatar--large">{initialsOf(name)}</span>
      <input
        autoFocus
        aria-label="Name"
        placeholder="Name"
        value={name}
        maxLength={usersConfig.maxNameLength}
        onChange={(e) => {
          setName(e.target.value);
          setError(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onDone();
          }
        }}
      />
      {error && <p className="user-tile__error">{error}</p>}
      <div className="user-tile__actions">
        <button type="submit" className="primary" disabled={busy}>
          {submitLabel}
        </button>
        <button type="button" disabled={busy} onClick={onDone}>
          Cancel
        </button>
      </div>
      {onDelete && (
        <button type="button" className="user-tile__delete" disabled={busy} onClick={() => void run(onDelete)}>
          Delete user
        </button>
      )}
    </form>
  );
}
