import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { webBluetoothConnector } from './webBluetooth';

/** Behaves like Chrome on macOS: gatt.connect() is refused unless the device was seen in a scan. */
class FakeDevice extends EventTarget {
  id = 'dev';
  name = 'AVANTI COG';
  known = true;
  scans: AbortSignal[] = [];
  watchAdvertisements?: (options: { signal: AbortSignal }) => Promise<void>;
  gatt = {
    connected: false,
    connect: async () => {
      if (!this.known) throw new DOMException('Bluetooth Device is no longer in range.', 'NetworkError');
      this.gatt.connected = true;
      return this.gatt;
    },
    disconnect: () => {
      if (!this.gatt.connected) return;
      this.gatt.connected = false;
      this.dispatchEvent(new Event('gattserverdisconnected'));
    },
  };

  /** Turns on the experimental browser feature. */
  enableScanning(): void {
    this.watchAdvertisements = async ({ signal }) => void this.scans.push(signal);
  }

  advertise(): void {
    this.known = true;
    this.dispatchEvent(new Event('advertisementreceived'));
  }

  loseLink(): void {
    this.known = false;
    this.gatt.disconnect();
  }
}

describe('Web Bluetooth connection', () => {
  let device: FakeDevice;
  const connector = webBluetoothConnector({ connectTimeoutMs: 1000, advertisementTimeoutMs: 5000 });

  beforeEach(() => {
    vi.useFakeTimers();
    device = new FakeDevice();
    vi.stubGlobal('navigator', { bluetooth: { requestDevice: async () => device } });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('connects a freshly chosen device without a scan', async () => {
    device.enableScanning();
    const link = await connector({});
    await link.connect();
    expect(link.connected).toBe(true);
    expect(device.scans).toHaveLength(0);
  });

  it('waits for the device to advertise before it reconnects, then stops the scan', async () => {
    device.enableScanning();
    const link = await connector({});
    const lost = vi.fn();
    link.onDisconnected(lost);
    await link.connect();
    device.loseLink();
    expect(lost).toHaveBeenCalledOnce();

    const reconnect = link.connect();
    await vi.advanceTimersByTimeAsync(3000);
    expect(link.connected).toBe(false);
    device.advertise();
    await reconnect;
    expect(link.connected).toBe(true);
    expect(device.scans[0]?.aborted).toBe(true);
  });

  it('gives up looking after the timeout and still tries to connect', async () => {
    device.enableScanning();
    const link = await connector({});
    await link.connect();
    device.loseLink();
    const reconnect = expect(link.connect()).rejects.toThrow(/no longer in range/);
    await vi.advanceTimersByTimeAsync(5000);
    await reconnect;
    expect(device.scans[0]?.aborted).toBe(true);
  });

  it('stops looking when the user disconnects', async () => {
    device.enableScanning();
    const link = await connector({});
    await link.connect();
    device.loseLink();
    const reconnect = expect(link.connect()).rejects.toThrow(/cancelled/);
    link.disconnect();
    await reconnect;
    expect(device.scans[0]?.aborted).toBe(true);
  });

  it('connects directly when the browser cannot scan', async () => {
    const link = await connector({});
    expect(link.canRediscover).toBe(false);
    await link.connect();
    device.loseLink();
    await expect(link.connect()).rejects.toThrow(/no longer in range/);
  });
});
