import { describe, expect, it } from 'vitest';
import { ManualClock } from '../../time/clock';
import type { ButtonEvent, HeartRateData, TrainerData } from '../types';
import { SimController } from './simController';
import { SimHeartRate, type SimHeartRateConfig } from './simHeartRate';
import { SimTrainer, type SimTrainerConfig } from './simTrainer';

const trainerConfig: SimTrainerConfig = {
  updateIntervalMs: 250,
  powerTimeConstantS: 1,
  powerNoiseW: 0,
  cadenceNoiseRpm: 0,
  initialRiderPowerW: 150,
  initialCadenceRpm: 90,
};

function connectedTrainer() {
  const clock = new ManualClock();
  const trainer = new SimTrainer(clock, trainerConfig);
  const data: TrainerData[] = [];
  trainer.onData((d) => data.push(d));
  return { clock, trainer, data, last: () => data.at(-1) };
}

describe('SimTrainer', () => {
  it('only reports data while connected', async () => {
    const { clock, trainer, data } = connectedTrainer();
    clock.advance(1000);
    expect(data).toHaveLength(0);

    await trainer.connect();
    expect(trainer.state).toBe('connected');
    clock.advance(1000);
    expect(data).toHaveLength(4);

    await trainer.disconnect();
    clock.advance(1000);
    expect(data).toHaveLength(4);
  });

  it('ramps towards the rider power with a lag', async () => {
    const { clock, trainer, last } = connectedTrainer();
    await trainer.connect();

    clock.advance(1000); // one time constant: ~63 %
    expect(last()?.powerW).toBeGreaterThan(85);
    expect(last()?.powerW).toBeLessThan(105);

    clock.advance(10_000);
    expect(last()?.powerW).toBe(150);
    expect(last()?.cadenceRpm).toBe(90);
  });

  it('holds the ERG target regardless of rider power, and releases it', async () => {
    const { clock, trainer, last } = connectedTrainer();
    await trainer.connect();
    await trainer.setResistance({ kind: 'erg', watts: 250 });
    trainer.setRiderPower(100);
    clock.advance(10_000);
    expect(last()?.powerW).toBe(250);

    await trainer.setResistance({ kind: 'released' });
    clock.advance(10_000);
    expect(last()?.powerW).toBe(100);
  });

  it('follows the rider power in simulation mode', async () => {
    const { clock, trainer, last } = connectedTrainer();
    await trainer.connect();
    await trainer.setResistance({ kind: 'simulation', simulation: { windSpeedMps: 0, gradePct: 6, crr: 0.004, cwKgPerM: 0.2 } });
    trainer.setRiderPower(220);
    clock.advance(10_000);
    expect(last()?.powerW).toBe(220);
    expect(trainer.ergTarget).toBeNull();
  });

  it('reports zero power and cadence when the rider stops pedaling', async () => {
    const { clock, trainer, last } = connectedTrainer();
    await trainer.connect();
    await trainer.setResistance({ kind: 'erg', watts: 200 });
    clock.advance(5000);
    trainer.setCadence(0);
    clock.advance(250);
    expect(last()).toMatchObject({ powerW: 0, cadenceRpm: 0 });
  });
});

describe('SimHeartRate', () => {
  const config: SimHeartRateConfig = {
    updateIntervalMs: 1000,
    restBpm: 60,
    maxBpm: 180,
    powerAtMaxW: 400,
    timeConstantS: 20,
  };

  it('settles at a value proportional to power', async () => {
    const clock = new ManualClock();
    let power = 200;
    const hr = new SimHeartRate(clock, config, () => power);
    const data: HeartRateData[] = [];
    hr.onData((d) => data.push(d));
    await hr.connect();

    clock.advance(5_000);
    expect(data.at(-1)?.bpm).toBeLessThan(120);

    clock.advance(300_000);
    expect(data.at(-1)?.bpm).toBe(120); // 60 + 120 * 200/400

    power = 1000; // above powerAtMaxW is clamped
    clock.advance(300_000);
    expect(data.at(-1)?.bpm).toBe(180);
  });
});

describe('SimController', () => {
  it('emits press/release edges only while connected', async () => {
    const clock = new ManualClock(42);
    const controller = new SimController(clock);
    const events: ButtonEvent[] = [];
    controller.onButton((e) => events.push(e));

    controller.press('plus');
    expect(events).toHaveLength(0);

    await controller.connect();
    controller.press('plus');
    controller.release('plus');
    expect(events).toEqual([
      { timestamp: 42, button: 'plus', pressed: true },
      { timestamp: 42, button: 'plus', pressed: false },
    ]);
  });
});
