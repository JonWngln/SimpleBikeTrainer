import type { BleConnection, BleConnector } from '../../ble/transport';
import { decodeHeartRateMeasurement, HRS } from '../../protocols/heartRate';
import type { Clock } from '../../time/clock';
import { Emitter, type Unsubscribe } from '../../util/emitter';
import type { HeartRateData, HeartRateMonitor } from '../types';
import { BleDevice, type ReconnectConfig } from './bleDevice';

/** Standard Bluetooth heart-rate strap (Heart Rate Service 0x180D). */
export class BleHeartRate extends BleDevice implements HeartRateMonitor {
  private readonly dataEmitter = new Emitter<HeartRateData>();

  constructor(connector: BleConnector, clock: Clock, reconnect: ReconnectConfig) {
    super('Bluetooth heart rate', connector, { services: [HRS.service], rememberAs: 'heartRate' }, clock, reconnect);
  }

  onData(listener: (data: HeartRateData) => void): Unsubscribe {
    return this.dataEmitter.on(listener);
  }

  protected override async setup(connection: BleConnection): Promise<void> {
    await connection.subscribe(HRS.service, HRS.measurement, (value) => {
      let measurement;
      try {
        measurement = decodeHeartRateMeasurement(value);
      } catch {
        return;
      }
      // Straps report 0 or "no contact" while being put on; treat as no data.
      if (measurement.bpm <= 0 || measurement.contactDetected === false) return;
      this.dataEmitter.emit({ timestamp: this.clock.now(), bpm: measurement.bpm });
    });
  }
}
