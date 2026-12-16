import type { SbtDatabase, StoredWorkout } from '../storage/db';
import { parseZwo, type Workout } from './zwo';

const SEEDED_KEY = 'seededWorkouts';

export type WorkoutSummary = Omit<StoredWorkout, 'zwo'>;

/** `.zwo` workouts in IndexedDB (SPEC §8). */
export class WorkoutLibrary {
  constructor(private readonly db: SbtDatabase) {}

  /** Built-in first, then imports, newest first; without the `.zwo` text. */
  async list(): Promise<WorkoutSummary[]> {
    const all = await this.db.workouts.orderBy('createdAt').reverse().toArray();
    return all.sort((a, b) => Number(b.builtIn) - Number(a.builtIn)).map(({ zwo: _zwo, ...summary }) => summary);
  }

  /** Validates and stores a `.zwo` file. Throws ZwoParseError for unusable files. */
  async importZwo(fileName: string, xml: string, builtIn = false): Promise<WorkoutSummary> {
    const workout = parseZwo(xml, fileName.replace(/\.zwo$/i, '') || 'Workout');
    const record: Omit<StoredWorkout, 'id'> = {
      name: workout.name,
      description: workout.description,
      zwo: xml,
      createdAt: Date.now(),
      totalDurationS: workout.totalDurationS,
      builtIn,
    };
    const id = await this.db.workouts.add(record as StoredWorkout);
    const { zwo: _zwo, ...summary } = { ...record, id };
    return summary;
  }

  async load(id: number): Promise<Workout | null> {
    const stored = await this.db.workouts.get(id);
    return stored ? parseZwo(stored.zwo, stored.name) : null;
  }

  async remove(id: number): Promise<void> {
    await this.db.workouts.delete(id);
  }

  /**
   * Adds sample workouts not seeded before (first start, or new samples in a later version).
   * A sample the user deleted stays deleted.
   */
  async seedBuiltIn(files: { fileName: string; xml: string }[]): Promise<void> {
    await this.db.transaction('rw', this.db.workouts, this.db.settings, async () => {
      const seeded = (await this.db.settings.get(SEEDED_KEY))?.value;
      const done = new Set(Array.isArray(seeded) ? (seeded as string[]) : []);
      for (const file of files) {
        if (done.has(file.fileName)) continue;
        await this.importZwo(file.fileName, file.xml, true);
        done.add(file.fileName);
      }
      await this.db.settings.put({ key: SEEDED_KEY, value: [...done] });
    });
  }
}
