export type Listener<T> = (value: T) => void;
export type Unsubscribe = () => void;

/** Minimal typed event emitter. Listener errors are isolated so one bad subscriber can't break others. */
export class Emitter<T> {
  private readonly listeners = new Set<Listener<T>>();

  on(listener: Listener<T>): Unsubscribe {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit(value: T): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(value);
      } catch (error) {
        console.error('Emitter listener failed', error);
      }
    }
  }

  get size(): number {
    return this.listeners.size;
  }
}
