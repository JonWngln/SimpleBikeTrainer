import { describe, expect, it } from 'vitest';
import { SimController } from '../core/devices/sim/simController';
import { ManualClock } from '../core/time/clock';
import { DeviceSlot } from './deviceSlot';

describe('DeviceSlot', () => {
  it('can start with Bluetooth, as outside debug mode', () => {
    const clock = new ManualClock();
    const sim = new SimController(clock);
    const ble = new SimController(clock);
    const slot = new DeviceSlot({ sim: () => sim, bluetooth: () => ble }, 'bluetooth');
    expect(slot.getSnapshot()).toEqual({ source: 'bluetooth', device: ble });
  });

  it('starts with the simulator and swaps sources, disconnecting the old device', async () => {
    const clock = new ManualClock();
    const created: SimController[] = [];
    const make = () => {
      const device = new SimController(clock);
      created.push(device);
      return device;
    };
    const slot = new DeviceSlot({ sim: make, bluetooth: make });
    let changes = 0;
    slot.subscribe(() => changes++);

    const sim = slot.device;
    await sim.connect();
    expect(slot.getSnapshot().source).toBe('sim');

    expect(slot.use('sim')).toBe(sim);
    expect(changes).toBe(0);

    const ble = slot.use('bluetooth');
    expect(ble).not.toBe(sim);
    expect(sim.state).toBe('disconnected');
    expect(slot.getSnapshot()).toEqual({ source: 'bluetooth', device: ble });
    expect(changes).toBe(1);
    expect(created).toHaveLength(2);
  });
});
