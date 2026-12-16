/** Self-made sample workouts shipped with the app (SPEC §8), from `src/workouts/*.zwo`. */
const files = import.meta.glob<string>('../workouts/*.zwo', { query: '?raw', import: 'default', eager: true });

export const builtInWorkouts: { fileName: string; xml: string }[] = Object.entries(files).map(([path, xml]) => ({
  fileName: path.split('/').at(-1) ?? 'workout.zwo',
  xml,
}));
