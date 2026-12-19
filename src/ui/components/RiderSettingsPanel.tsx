import { useEffect, useState } from 'react';
import type { Drivetrain } from '../../core/physics/drivetrain';
import type { RiderSettings, RiderSettingsStore, ShiftingMode } from '../../core/settings/riderSettings';
import { useStore } from '../hooks';

type NumberField = 'riderMassKg' | 'bikeMassKg' | 'heightCm' | 'ftpW' | 'manualDifficultyPct';

const FIELDS: { key: NumberField; label: string; unit: string }[] = [
  { key: 'riderMassKg', label: 'Rider weight', unit: 'kg' },
  { key: 'heightCm', label: 'Height', unit: 'cm' },
  { key: 'bikeMassKg', label: 'Bike weight', unit: 'kg' },
  { key: 'ftpW', label: 'FTP', unit: 'W' },
];

const DIFFICULTY_FIELD = { key: 'manualDifficultyPct', label: 'Manual difficulty', unit: '%' } as const;

/**
 * Rider settings (SPEC §6). Saved on blur / Enter; everything else is tuned in JSON. Height scales
 * the CdA. Manual difficulty scales the grade the trainer simulates in manual shifting (§3.1).
 * Auto-pause (§9.1) is a toggle, saved right away.
 */
export function RiderSettingsPanel({ store, drivetrains }: { store: RiderSettingsStore; drivetrains: Drivetrain[] }) {
  const settings = useStore(store);
  return (
    <section className="settings">
      <h2>Rider</h2>
      <div className="settings__grid">
        {FIELDS.map((field) => (
          <NumberInput key={field.key} field={field} settings={settings} store={store} />
        ))}
        <label className="settings__wide">
          Drivetrain
          <select value={settings.drivetrainId} onChange={(e) => void store.update({ drivetrainId: e.target.value })}>
            {drivetrains.map((drivetrain) => (
              <option key={drivetrain.id} value={drivetrain.id}>
                {drivetrain.name} ({drivetrain.gears.length} gears)
              </option>
            ))}
          </select>
        </label>
        <label>
          Shifting
          <select value={settings.shiftingMode} onChange={(e) => void store.update({ shiftingMode: e.target.value as ShiftingMode })}>
            <option value="virtual">Virtual (SBT gears)</option>
            <option value="manual">Manual (on the bike)</option>
          </select>
        </label>
        <NumberInput field={DIFFICULTY_FIELD} settings={settings} store={store} />
        <label className="settings__wide settings__toggle">
          <input type="checkbox" checked={settings.autoPause} onChange={(e) => void store.update({ autoPause: e.target.checked })} />
          <span>
            Auto-pause
            <small>Pauses the ride when you stop pedaling and the bike comes to a stop; descents can be coasted.</small>
          </span>
        </label>
      </div>
    </section>
  );
}

function NumberInput({
  field,
  settings,
  store,
}: {
  field: { key: NumberField; label: string; unit: string };
  settings: RiderSettings;
  store: RiderSettingsStore;
}) {
  const stored = settings[field.key];
  const [draft, setDraft] = useState(String(stored));
  // Follow the store (initial load, clamping) unless the user is typing something else.
  useEffect(() => setDraft(String(stored)), [stored]);

  const commit = () => {
    const value = Number(draft.replace(',', '.'));
    if (draft.trim() === '' || !Number.isFinite(value)) {
      setDraft(String(stored));
      return;
    }
    void store.update({ [field.key]: value }).then(() => setDraft(String(store.getSnapshot()[field.key])));
  };

  return (
    <label>
      {field.label}
      <span className="settings__input">
        <input
          inputMode="decimal"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        <small>{field.unit}</small>
      </span>
    </label>
  );
}
