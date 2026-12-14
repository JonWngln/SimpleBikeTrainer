import { useSyncExternalStore } from 'react';
import type { PacketLog } from '../../core/ble/packetLog';

/** Dev tool: download raw BLE traffic as JSON to turn real captures into test fixtures. */
export function BleLogPanel({ log }: { log: PacketLog }) {
  const size = useSyncExternalStore(log.subscribe, log.getSize);
  const download = () => {
    const blob = new Blob([log.toJson()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sbt-ble-log-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <section className="ble-log">
      <span>BLE log: {size.toLocaleString()} packets</span>
      <button type="button" disabled={size === 0} onClick={download}>
        Download
      </button>
      <button type="button" disabled={size === 0} onClick={() => log.clear()}>
        Clear
      </button>
    </section>
  );
}
