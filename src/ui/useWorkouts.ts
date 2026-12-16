import { useCallback, useEffect, useState } from 'react';
import type { WorkoutLibrary, WorkoutSummary } from '../core/workout/workoutLibrary';
import type { Workout } from '../core/workout/zwo';

export interface WorkoutsState {
  workouts: WorkoutSummary[];
  /** null: no workout, Free Roam. */
  selectedId: number | null;
  /** The selected workout, parsed, for the preview. */
  selected: Workout | null;
  error: string | null;
  select(id: number | null): Promise<void>;
  importFiles(files: FileList | File[]): Promise<void>;
  remove(id: number): Promise<void>;
  dismissError(): void;
}

/** The workout list in the start dialog. */
export function useWorkouts(library: WorkoutLibrary): WorkoutsState {
  const [workouts, setWorkouts] = useState<WorkoutSummary[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [selected, setSelected] = useState<Workout | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => setWorkouts(await library.list()), [library]);

  useEffect(() => {
    // The samples are seeded at startup; list a little later too in case that is still running.
    void refresh();
    const timer = setTimeout(() => void refresh(), 500);
    return () => clearTimeout(timer);
  }, [refresh]);

  const select = useCallback(
    async (id: number | null) => {
      try {
        setSelected(id === null ? null : await library.load(id));
        setSelectedId(id);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    },
    [library],
  );

  const importFiles = useCallback(
    async (files: FileList | File[]) => {
      const failures: string[] = [];
      let last: number | null = null;
      for (const file of Array.from(files)) {
        try {
          last = (await library.importZwo(file.name, await file.text())).id;
        } catch (e) {
          failures.push(`${file.name}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      await refresh();
      if (last !== null) await select(last);
      setError(failures.length > 0 ? failures.join('\n') : null);
    },
    [library, refresh, select],
  );

  const remove = useCallback(
    async (id: number) => {
      await library.remove(id);
      if (id === selectedId) await select(null);
      await refresh();
    },
    [library, refresh, select, selectedId],
  );

  return { workouts, selectedId, selected, error, select, importFiles, remove, dismissError: () => setError(null) };
}
