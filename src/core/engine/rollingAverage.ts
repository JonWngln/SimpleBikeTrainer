/** Average over the last `size` values (fewer while filling up). */
export class RollingAverage {
  private readonly values: number[] = [];
  private sum = 0;

  constructor(private readonly size: number) {
    if (!Number.isInteger(size) || size < 1) throw new Error('size must be a positive integer');
  }

  push(value: number): void {
    this.values.push(value);
    this.sum += value;
    if (this.values.length > this.size) this.sum -= this.values.shift() ?? 0;
  }

  get value(): number {
    return this.values.length === 0 ? 0 : this.sum / this.values.length;
  }

  reset(): void {
    this.values.length = 0;
    this.sum = 0;
  }
}
